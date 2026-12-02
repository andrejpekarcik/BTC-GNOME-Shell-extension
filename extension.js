import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Slider from 'resource:///org/gnome/shell/ui/slider.js';

const API_URL = 'https://query2.finance.yahoo.com/v8/finance/chart/BTC-USD?interval=1d&range=10d';
const DEFAULT_INTERVAL_SECONDS = 60;
const MIN_INTERVAL_SECONDS = 10;
const DEFAULT_FONT_SIZE = 18;
const DEFAULT_MENU_FONT_SIZE = 16;
const MIN_FONT_SIZE = 9;
const MAX_FONT_SIZE = 36;

const REFRESH_INTERVALS = [
    { label: '15 seconds', seconds: 15 },
    { label: '30 seconds', seconds: 30 },
    { label: '1 minute', seconds: 60 },
    { label: '5 minutes', seconds: 300 },
    { label: '15 minutes', seconds: 900 },
    { label: '30 minutes', seconds: 1800 },
];

function formatUsd(value, showDecimals = true, showDollar = true) {
    if (typeof value !== 'number' || !Number.isFinite(value))
        return '--';

    const digits = showDecimals ? 2 : 0;
    const prefix = showDollar ? '$' : '';
    return `${prefix}${value.toLocaleString('en-US', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    })}`;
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
            this._lastMarket = null;
            this._timeoutId = 0;
            this._cancellable = null;
            this._intervalItems = new Map();
            this._menuItemLabels = [];
            this._metaLabels = [];
            this._updatingMenuFontSlider = false;
            this._decoder = new TextDecoder('utf-8');
            this._session = new Soup.Session({
                timeout: 15,
                user_agent: 'Mozilla/5.0',
            });

            const box = new St.BoxLayout({
                style_class: 'panel-status-menu-box btc-ticker-box',
            });

            this._btcIcon = new St.Label({
                text: '₿',
                y_align: Clutter.ActorAlign.CENTER,
                style_class: 'btc-ticker-icon',
                rotation_angle_z: 15,
            });
            this._btcIcon.set_pivot_point(0.5, 0.5);

            this._label = new St.Label({
                text: '...',
                y_align: Clutter.ActorAlign.CENTER,
                style_class: 'btc-ticker-label',
            });

            box.add_child(this._btcIcon);
            box.add_child(this._label);
            this.add_child(box);

            this._buildMenu();

            this._intervalChangedId = this._settings.connect('changed::refresh-interval', () => {
                this._syncRefreshIntervalUi();
                this._scheduleNextRefresh();
            });

            this._fontSizeChangedId = this._settings.connect('changed::font-size', () => {
                this._syncFontSizeUi();
            });

            this._menuFontSizeChangedId = this._settings.connect('changed::menu-font-size', () => {
                this._syncMenuFontSizeUi();
            });

            this._showDecimalsChangedId = this._settings.connect('changed::show-decimals', () => {
                this._syncShowDecimalsUi();
                if (this._lastMarket)
                    this._renderMarket(this._lastMarket);
            });

            this._showSymbolsChangedId = this._settings.connect('changed::show-symbols', () => {
                this._syncShowSymbolsUi();
                if (this._lastMarket)
                    this._renderMarket(this._lastMarket);
            });

            this._syncRefreshIntervalUi();
            this._syncFontSizeUi();
            this._syncMenuFontSizeUi();
            this._syncShowDecimalsUi();
            this._syncShowSymbolsUi();
            this._fetchPrice();
            this._scheduleNextRefresh();
        }

        _buildMenu() {
            this.menu.box.add_style_class_name('btc-ticker-menu');

            const logoItem = new PopupMenu.PopupBaseMenuItem({
                reactive: false,
                can_focus: false,
            });
            this._menuBtcIcon = new St.Label({
                text: '₿',
                x_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                style_class: 'btc-menu-logo',
                rotation_angle_z: 15,
            });
            this._menuBtcIcon.set_pivot_point(0.5, 0.5);
            logoItem.add_child(this._menuBtcIcon);
            this.menu.addMenuItem(logoItem);

            this._rangeItem = new PopupMenu.PopupMenuItem('24h: --', {
                reactive: false,
                can_focus: false,
            });
            this._rangeItem.label.add_style_class_name('btc-menu-meta');
            this._metaLabels.push(this._rangeItem.label);
            this.menu.addMenuItem(this._rangeItem);

            this._statusItem = new PopupMenu.PopupMenuItem('Updated: --', {
                reactive: false,
                can_focus: false,
            });
            this._statusItem.label.add_style_class_name('btc-menu-meta');
            this._metaLabels.push(this._statusItem.label);
            this.menu.addMenuItem(this._statusItem);

            const fontHeader = new PopupMenu.PopupSeparatorMenuItem('Font Size');
            if (fontHeader.label) {
                fontHeader.label.add_style_class_name('btc-menu-section-title');
                this._metaLabels.push(fontHeader.label);
            }
            this.menu.addMenuItem(fontHeader);

            const fontRow = new PopupMenu.PopupBaseMenuItem({
                reactive: false,
                can_focus: false,
            });

            const fontTitle = new St.Label({
                text: 'Panel',
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
                style_class: 'btc-menu-item-label',
            });
            this._menuItemLabels.push(fontTitle);

            const controls = new St.BoxLayout({
                style_class: 'btc-font-controls',
                y_align: Clutter.ActorAlign.CENTER,
            });

            this._fontDecBtn = new St.Button({
                label: '-',
                style_class: 'button btc-font-btn',
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._fontDecBtn.connect('clicked', () => {
                this._adjustFontSize(-1);
            });

            this._fontValueLabel = new St.Label({
                text: `${DEFAULT_FONT_SIZE}px`,
                style_class: 'btc-font-value',
                y_align: Clutter.ActorAlign.CENTER,
            });

            this._fontIncBtn = new St.Button({
                label: '+',
                style_class: 'button btc-font-btn',
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._fontIncBtn.connect('clicked', () => {
                this._adjustFontSize(1);
            });

            controls.add_child(this._fontDecBtn);
            controls.add_child(this._fontValueLabel);
            controls.add_child(this._fontIncBtn);

            fontRow.add_child(fontTitle);
            fontRow.add_child(controls);
            this.menu.addMenuItem(fontRow);

            const menuFontRow = new PopupMenu.PopupBaseMenuItem({
                activate: false,
            });

            const menuFontTitle = new St.Label({
                text: 'Menu',
                y_align: Clutter.ActorAlign.CENTER,
                style_class: 'btc-menu-item-label',
            });
            this._menuItemLabels.push(menuFontTitle);

            const initialSliderPos =
                (this._getMenuFontSize() - MIN_FONT_SIZE) / (MAX_FONT_SIZE - MIN_FONT_SIZE);
            this._menuFontSlider = new Slider.Slider(initialSliderPos);
            this._menuFontSlider.add_style_class_name('btc-font-slider');
            this._menuFontSlider.x_expand = true;
            this._menuFontSlider.y_align = Clutter.ActorAlign.CENTER;
            this._menuFontSlider.connect('notify::value', () => {
                if (this._updatingMenuFontSlider || !this._settings)
                    return;
                const next = Math.round(
                    MIN_FONT_SIZE + this._menuFontSlider.value * (MAX_FONT_SIZE - MIN_FONT_SIZE)
                );
                if (next !== this._settings.get_int('menu-font-size')) {
                    this._updatingMenuFontSlider = true;
                    try {
                        this._settings.set_int('menu-font-size', next);
                    } finally {
                        this._updatingMenuFontSlider = false;
                    }
                }
            });

            this._menuFontValueLabel = new St.Label({
                text: `${DEFAULT_MENU_FONT_SIZE}px`,
                style_class: 'btc-font-value',
                y_align: Clutter.ActorAlign.CENTER,
            });

            menuFontRow.add_child(menuFontTitle);
            menuFontRow.add_child(this._menuFontSlider);
            menuFontRow.add_child(this._menuFontValueLabel);
            this.menu.addMenuItem(menuFontRow);

            this._decimalsItem = new PopupMenu.PopupSwitchMenuItem(
                'Show Decimals',
                this._getShowDecimals()
            );
            this._decimalsItem.label.add_style_class_name('btc-menu-item-label');
            this._menuItemLabels.push(this._decimalsItem.label);
            this._decimalsItem.activate = () => {
                this._decimalsItem.toggle();
            };
            this._decimalsItem.connect('toggled', (_item, state) => {
                if (this._settings && this._settings.get_boolean('show-decimals') !== state)
                    this._settings.set_boolean('show-decimals', state);
            });
            this.menu.addMenuItem(this._decimalsItem);

            this._symbolsItem = new PopupMenu.PopupSwitchMenuItem(
                'Show ₿ / $',
                this._getShowSymbols()
            );
            this._symbolsItem.label.add_style_class_name('btc-menu-item-label');
            this._menuItemLabels.push(this._symbolsItem.label);
            this._symbolsItem.activate = () => {
                this._symbolsItem.toggle();
            };
            this._symbolsItem.connect('toggled', (_item, state) => {
                if (this._settings && this._settings.get_boolean('show-symbols') !== state)
                    this._settings.set_boolean('show-symbols', state);
            });
            this.menu.addMenuItem(this._symbolsItem);

            const intervalHeader = new PopupMenu.PopupSeparatorMenuItem('Refresh Interval');
            if (intervalHeader.label) {
                intervalHeader.label.add_style_class_name('btc-menu-section-title');
                this._metaLabels.push(intervalHeader.label);
            }
            this.menu.addMenuItem(intervalHeader);

            for (const option of REFRESH_INTERVALS) {
                const item = new PopupMenu.PopupMenuItem(option.label);
                item.label.add_style_class_name('btc-menu-item-label');
                this._menuItemLabels.push(item.label);
                item.activate = () => {
                    this._setRefreshInterval(option.seconds);
                };
                this.menu.addMenuItem(item);
                this._intervalItems.set(option.seconds, item);
            }

            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

            const refreshNowItem = new PopupMenu.PopupMenuItem('Refresh Now');
            refreshNowItem.label.add_style_class_name('btc-menu-item-label');
            this._menuItemLabels.push(refreshNowItem.label);
            refreshNowItem.connect('activate', () => {
                this._fetchPrice();
            });
            this.menu.addMenuItem(refreshNowItem);
        }

        _getFontSize() {
            const value = this._settings?.get_int('font-size') ?? DEFAULT_FONT_SIZE;
            return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, value));
        }

        _adjustFontSize(delta) {
            if (!this._settings)
                return;

            const next = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, this._getFontSize() + delta));
            if (next !== this._settings.get_int('font-size'))
                this._settings.set_int('font-size', next);
        }

        _syncFontSizeUi() {
            const size = this._getFontSize();

            this._btcIcon.set_style(`font-size: ${size}px;`);
            this._label.set_style(`font-size: ${size}px;`);
            this._fontValueLabel.set_text(`${size}px`);

            const canDec = size > MIN_FONT_SIZE;
            const canInc = size < MAX_FONT_SIZE;
            this._fontDecBtn.reactive = canDec;
            this._fontDecBtn.opacity = canDec ? 255 : 110;
            this._fontIncBtn.reactive = canInc;
            this._fontIncBtn.opacity = canInc ? 255 : 110;
        }

        _getMenuFontSize() {
            const value = this._settings?.get_int('menu-font-size') ?? DEFAULT_MENU_FONT_SIZE;
            return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, value));
        }

        _syncMenuFontSizeUi() {
            const size = this._getMenuFontSize();
            const logoSize = Math.min(48, Math.round(size * 1.6));
            const metaSize = Math.max(9, size - 2);

            this._menuBtcIcon.set_style(`font-size: ${logoSize}px;`);

            for (const label of this._menuItemLabels)
                label.set_style(`font-size: ${size}px;`);

            for (const label of this._metaLabels)
                label.set_style(`font-size: ${metaSize}px;`);

            this._fontValueLabel.set_style(`font-size: ${metaSize}px;`);
            this._menuFontValueLabel.set_text(`${size}px`);
            this._menuFontValueLabel.set_style(`font-size: ${metaSize}px;`);

            if (!this._updatingMenuFontSlider) {
                const targetSliderValue = (size - MIN_FONT_SIZE) / (MAX_FONT_SIZE - MIN_FONT_SIZE);
                if (Math.abs(this._menuFontSlider.value - targetSliderValue) > 0.001) {
                    this._updatingMenuFontSlider = true;
                    try {
                        this._menuFontSlider.value = targetSliderValue;
                    } finally {
                        this._updatingMenuFontSlider = false;
                    }
                }
            }
        }

        _getShowDecimals() {
            return this._settings?.get_boolean('show-decimals') ?? true;
        }

        _syncShowDecimalsUi() {
            this._decimalsItem?.setToggleState(this._getShowDecimals());
        }

        _getShowSymbols() {
            return this._settings?.get_boolean('show-symbols') ?? true;
        }

        _syncShowSymbolsUi() {
            const show = this._getShowSymbols();
            this._btcIcon.visible = show;
            this._symbolsItem?.setToggleState(show);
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
            this._lastMarket = market;

            this._renderMarket(market);

            const now = GLib.DateTime.new_now_local().format('%H:%M:%S');
            this._statusItem.label.set_text(`Updated: ${now}`);
        }

        _renderMarket(market) {
            const showDecimals = this._getShowDecimals();
            const showSymbols = this._getShowSymbols();
            this._label.set_text(formatUsd(market.price, showDecimals, showSymbols));

            if (market.dayLow !== null && market.dayHigh !== null) {
                this._rangeItem.visible = true;
                this._rangeItem.label.set_text(
                    `24h: ${formatUsd(market.dayLow, showDecimals, true)} - ${formatUsd(market.dayHigh, showDecimals, true)}`
                );
            } else {
                this._rangeItem.visible = false;
            }
        }

        _showError(reason) {
            if (!this._hasLoadedOnce)
                this._label.set_text('--');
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

            if (this._settings) {
                if (this._intervalChangedId) {
                    this._settings.disconnect(this._intervalChangedId);
                    this._intervalChangedId = 0;
                }
                if (this._fontSizeChangedId) {
                    this._settings.disconnect(this._fontSizeChangedId);
                    this._fontSizeChangedId = 0;
                }
                if (this._menuFontSizeChangedId) {
                    this._settings.disconnect(this._menuFontSizeChangedId);
                    this._menuFontSizeChangedId = 0;
                }
                if (this._showDecimalsChangedId) {
                    this._settings.disconnect(this._showDecimalsChangedId);
                    this._showDecimalsChangedId = 0;
                }
                if (this._showSymbolsChangedId) {
                    this._settings.disconnect(this._showSymbolsChangedId);
                    this._showSymbolsChangedId = 0;
                }
            }

            this._settings = null;
            this._lastMarket = null;
            this._intervalItems.clear();
            this._menuItemLabels = [];
            this._metaLabels = [];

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
