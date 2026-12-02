import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const REFRESH_INTERVALS = [
    {label: '15 seconds', seconds: 15},
    {label: '30 seconds', seconds: 30},
    {label: '1 minute', seconds: 60},
    {label: '5 minutes', seconds: 300},
    {label: '15 minutes', seconds: 900},
    {label: '30 minutes', seconds: 1800},
];

export default class BtcPricePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);

        const appearanceGroup = new Adw.PreferencesGroup({
            title: 'Appearance',
        });
        page.add(appearanceGroup);

        const fontSizeRow = Adw.SpinRow.new_with_range(9, 36, 1);
        fontSizeRow.set_title('Panel Font Size (px)');
        fontSizeRow.set_subtitle('Adjust the Pixeloid BTC ticker size in the top panel');
        settings.bind('font-size', fontSizeRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        appearanceGroup.add(fontSizeRow);

        const menuFontRow = new Adw.ActionRow({
            title: 'Menu Text Font Size',
            subtitle: 'Adjust text size inside the BTC dropdown menu',
        });

        const menuFontBox = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 8,
            valign: Gtk.Align.CENTER,
        });

        const menuFontScale = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment: new Gtk.Adjustment({
                lower: 9,
                upper: 36,
                step_increment: 1,
                page_increment: 2,
                value: settings.get_int('menu-font-size'),
            }),
            digits: 0,
            draw_value: false,
            width_request: 160,
            valign: Gtk.Align.CENTER,
        });

        const menuFontValueLabel = new Gtk.Label({
            label: `${settings.get_int('menu-font-size')}px`,
            width_chars: 4,
            xalign: 1,
            valign: Gtk.Align.CENTER,
        });

        let syncingMenuFont = false;
        const syncMenuFontPref = () => {
            const current = settings.get_int('menu-font-size');
            syncingMenuFont = true;
            if (Math.round(menuFontScale.get_value()) !== current)
                menuFontScale.set_value(current);
            menuFontValueLabel.set_label(`${current}px`);
            syncingMenuFont = false;
        };

        menuFontScale.connect('value-changed', () => {
            if (syncingMenuFont)
                return;
            const next = Math.round(menuFontScale.get_value());
            menuFontValueLabel.set_label(`${next}px`);
            if (settings.get_int('menu-font-size') !== next)
                settings.set_int('menu-font-size', next);
        });

        const menuFontChangedId = settings.connect('changed::menu-font-size', syncMenuFontPref);

        menuFontBox.append(menuFontScale);
        menuFontBox.append(menuFontValueLabel);
        menuFontRow.add_suffix(menuFontBox);
        appearanceGroup.add(menuFontRow);

        const decimalsRow = new Adw.ActionRow({
            title: 'Show Decimals',
            subtitle: 'Display two decimal places in USD prices',
        });
        const decimalsCheck = new Gtk.CheckButton({
            valign: Gtk.Align.CENTER,
        });
        settings.bind('show-decimals', decimalsCheck, 'active', Gio.SettingsBindFlags.DEFAULT);
        decimalsRow.add_suffix(decimalsCheck);
        decimalsRow.set_activatable_widget(decimalsCheck);
        appearanceGroup.add(decimalsRow);

        const symbolsRow = new Adw.ActionRow({
            title: 'Show ₿ / $ in Panel',
            subtitle: 'Display the Bitcoin and dollar glyphs in the top bar',
        });
        const symbolsCheck = new Gtk.CheckButton({
            valign: Gtk.Align.CENTER,
        });
        settings.bind('show-symbols', symbolsCheck, 'active', Gio.SettingsBindFlags.DEFAULT);
        symbolsRow.add_suffix(symbolsCheck);
        symbolsRow.set_activatable_widget(symbolsCheck);
        appearanceGroup.add(symbolsRow);

        const refreshGroup = new Adw.PreferencesGroup({
            title: 'Data Refresh',
        });
        page.add(refreshGroup);

        const intervalRow = new Adw.ComboRow({
            title: 'Refresh Interval',
            subtitle: 'How often to fetch the BTC-USD price from Yahoo Finance',
            model: Gtk.StringList.new(REFRESH_INTERVALS.map(option => option.label)),
        });

        const syncSelectedInterval = () => {
            const current = settings.get_int('refresh-interval');
            const idx = REFRESH_INTERVALS.findIndex(option => option.seconds === current);
            if (idx >= 0 && intervalRow.selected !== idx)
                intervalRow.selected = idx;
        };

        syncSelectedInterval();

        intervalRow.connect('notify::selected', () => {
            const option = REFRESH_INTERVALS[intervalRow.selected];
            if (option && settings.get_int('refresh-interval') !== option.seconds)
                settings.set_int('refresh-interval', option.seconds);
        });

        const changedId = settings.connect('changed::refresh-interval', syncSelectedInterval);
        window.connect('close-request', () => {
            settings.disconnect(changedId);
            settings.disconnect(menuFontChangedId);
            return false;
        });

        refreshGroup.add(intervalRow);
    }
}
