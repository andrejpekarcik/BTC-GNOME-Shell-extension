import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const API_URL = 'https://query2.finance.yahoo.com/v8/finance/chart/BTC-USD?interval=1d&range=10d';
const DEFAULT_INTERVAL_SECONDS = 60;
const MIN_INTERVAL_SECONDS = 10;

const REFRESH_INTERVALS = [
    {label: '15 seconds', seconds: 15},
    {label: '30 seconds', seconds: 30},
    {label: '1 minute', seconds: 60},
    {label: '5 minutes', seconds: 300},
    {label: '15 minutes', seconds: 900},
    {label: '30 minutes', seconds: 1800},
];

function formatUsd(value) {
    if (typeof value !== 'number' || !Number.isFinite(value))
        return '--';

    return `$${value.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;
}

function formatChangePercent(value) {
    if (typeof value !== 'number' || !Number.isFinite(value))
        return null;

    const sign = value >= 0 ? '+' : '';
    return `${sign}${value.toFixed(2)}%`;
}

function extractMarketData(payload) {
    const result = payload?.chart?.result?.[0];
    const meta = result?.meta;

    let price = meta?.regularMarketPrice;
    if (typeof price !== 'number' || !Number.isFinite(price)) {
        const closes = result?.indicators?.quote?.[0]?.close;
        if (Array.isArray(closes)) {
            for (let i = closes.length - 1; i >= 0; i--) {
                if (typeof closes[i] === 'number' && Number.isFinite(closes[i])) {
                    price = closes[i];
                    break;
                }
            }
        }
    }

    if (typeof price !== 'number' || !Number.isFinite(price))
        throw new Error('Missing BTC price in response');

    let changePercent = meta?.regularMarketChangePercent;
    if (typeof changePercent !== 'number' || !Number.isFinite(changePercent)) {
        const prevClose = meta?.chartPreviousClose;
        if (typeof prevClose === 'number' && Number.isFinite(prevClose) && prevClose > 0)
            changePercent = ((price - prevClose) / prevClose) * 100;
        else
            changePercent = null;
    }

    return {
        price,
        changePercent,
        dayHigh: typeof meta?.regularMarketDayHigh === 'number' ? meta.regularMarketDayHigh : null,
        dayLow: typeof meta?.regularMarketDayLow === 'number' ? meta.regularMarketDayLow : null,
    };
}

const BtcPriceIndicator = GObject.registerClass(
class BtcPriceIndicator extends PanelMenu.Button {
    _init(settings) {
        super._init(0.0, 'BTC Price Ticker', false);

        this._settings = settings;
        this._destroyed = false;
        this._hasLoadedOnce = false;
        this._timeoutId = 0;
        this._cancellable = null;
        this._intervalItems = new Map();
        this._decoder = new TextDecoder('utf-8');
        this._session = new Soup.Session({
            timeout: 15,
            user_agent: 'Mozilla/5.0',
        });

        const box = new St.BoxLayout({
            style_class: 'panel-status-menu-box btc-ticker-box',
        });

        this._label = new St.Label({
            text: '₿ ...',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'btc-ticker-label',
        });

        box.add_child(this._label);
        this.add_child(box);

        this._buildMenu();

        this._settingsChangedId = this._settings.connect('changed::refresh-interval', () => {
            this._syncRefreshIntervalUi();
            this._scheduleNextRefresh();
        });

        this._syncRefreshIntervalUi();
        this._fetchPrice();
        this._scheduleNextRefresh();
    }

    _buildMenu() {
        this.menu.box.add_style_class_name('btc-ticker-menu');

        this._priceItem = new PopupMenu.PopupMenuItem('BTC/USD: Loading...', {
            reactive: false,
            can_focus: false,
        });
        this._priceItem.label.add_style_class_name('btc-menu-price');
        this.menu.addMenuItem(this._priceItem);

        this._rangeItem = new PopupMenu.PopupMenuItem('24h: --', {
            reactive: false,
            can_focus: false,
        });
        this._rangeItem.label.add_style_class_name('btc-menu-meta');
        this.menu.addMenuItem(this._rangeItem);

        this._statusItem = new PopupMenu.PopupMenuItem('Updated: --', {
            reactive: false,
            can_focus: false,
        });
        this._statusItem.label.add_style_class_name('btc-menu-meta');
        this.menu.addMenuItem(this._statusItem);

        const intervalHeader = new PopupMenu.PopupSeparatorMenuItem('Refresh Interval');
        if (intervalHeader.label)
            intervalHeader.label.add_style_class_name('btc-menu-section-title');
        this.menu.addMenuItem(intervalHeader);

        for (const option of REFRESH_INTERVALS) {
            const item = new PopupMenu.PopupMenuItem(option.label);
            item.label.add_style_class_name('btc-menu-item-label');
            item.connect('activate', () => {
                this._setRefreshInterval(option.seconds);
            });
            this.menu.addMenuItem(item);
            this._intervalItems.set(option.seconds, item);
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const refreshNowItem = new PopupMenu.PopupMenuItem('Refresh Now');
        refreshNowItem.label.add_style_class_name('btc-menu-item-label');
        refreshNowItem.connect('activate', () => {
            this._fetchPrice();
        });
        this.menu.addMenuItem(refreshNowItem);
    }

    _getRefreshInterval() {
        const value = this._settings?.get_int('refresh-interval') ?? DEFAULT_INTERVAL_SECONDS;
        return Math.max(MIN_INTERVAL_SECONDS, value);
    }

    _setRefreshInterval(seconds) {
        if (!this._settings)
            return;

        if (this._settings.get_int('refresh-interval') !== seconds) {
            this._settings.set_int('refresh-interval', seconds);
        } else {
            this._syncRefreshIntervalUi();
            this._scheduleNextRefresh();
        }
    }

    _syncRefreshIntervalUi() {
        const current = this._getRefreshInterval();
        for (const [seconds, item] of this._intervalItems.entries()) {
            item.setOrnament(
                seconds === current ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE
            );
        }
    }

    _scheduleNextRefresh() {
        if (this._timeoutId) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = 0;
        }

        if (this._destroyed)
            return;

        const interval = this._getRefreshInterval();
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, interval, () => {
            if (this._destroyed) {
                this._timeoutId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._fetchPrice();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _fetchPrice() {
        if (this._destroyed || !this._session)
            return;

        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;

        const message = Soup.Message.new('GET', API_URL);
        message.request_headers.append('Accept', 'application/json');

        this._session.send_and_read_async(
            message,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (session, res) => {
                if (this._cancellable === cancellable)
                    this._cancellable = null;

                let bytes;
                try {
                    bytes = session.send_and_read_finish(res);
                } catch (err) {
                    if (err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        return;
                    if (!this._destroyed)
                        this._showError(err.message || 'Network error');
                    return;
                }

                if (this._destroyed || cancellable.is_cancelled())
                    return;

                if (message.status_code !== Soup.Status.OK) {
                    this._showError(`HTTP ${message.status_code}`);
                    return;
                }

                try {
                    const data = bytes?.get_data();
                    if (!data)
                        throw new Error('Empty response');

                    const payload = JSON.parse(this._decoder.decode(data));
                    const market = extractMarketData(payload);
                    this._updateDisplay(market);
                } catch (err) {
                    this._showError(err.message || 'Parse error');
                }
            }
        );
    }

    _updateDisplay(market) {
        this._hasLoadedOnce = true;

        const formattedPrice = formatUsd(market.price);
        this._label.set_text(`₿ ${formattedPrice}`);

        const changeText = formatChangePercent(market.changePercent);
        this._priceItem.label.remove_style_class_name('btc-change-up');
        this._priceItem.label.remove_style_class_name('btc-change-down');

        if (changeText !== null) {
            this._priceItem.label.set_text(`BTC/USD  ${formattedPrice} (${changeText})`);
            this._priceItem.label.add_style_class_name(
                market.changePercent >= 0 ? 'btc-change-up' : 'btc-change-down'
            );
        } else {
            this._priceItem.label.set_text(`BTC/USD  ${formattedPrice}`);
        }

        if (market.dayLow !== null && market.dayHigh !== null) {
            this._rangeItem.visible = true;
            this._rangeItem.label.set_text(
                `24h: ${formatUsd(market.dayLow)} - ${formatUsd(market.dayHigh)}`
            );
        } else {
            this._rangeItem.visible = false;
        }

        const now = GLib.DateTime.new_now_local().format('%H:%M:%S');
        this._statusItem.label.set_text(`Updated: ${now}`);
    }

    _showError(reason) {
        if (!this._hasLoadedOnce)
            this._label.set_text('₿ --');
        this._statusItem.label.set_text(`Error: ${reason}`);
    }

    destroy() {
        this._destroyed = true;

        if (this._timeoutId) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = 0;
        }

        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        if (this._session) {
            this._session.abort();
            this._session = null;
        }

        if (this._settings && this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }

        this._settings = null;
        this._intervalItems.clear();

        super.destroy();
    }
});

export default class BtcPriceExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._indicator = new BtcPriceIndicator(this._settings);
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
        this._settings = null;
    }
}
