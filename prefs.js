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
        fontSizeRow.set_title('Font Size (px)');
        fontSizeRow.set_subtitle('Adjust the Pixeloid ticker and menu font size');
        settings.bind('font-size', fontSizeRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        appearanceGroup.add(fontSizeRow);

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
            return false;
        });

        refreshGroup.add(intervalRow);
    }
}
