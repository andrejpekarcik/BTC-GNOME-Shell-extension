# BTC Price Ticker (GNOME Shell Extension)

A lightweight GNOME Shell (45–50) top-panel extension that displays the live Bitcoin price in USD from Yahoo Finance (`https://query2.finance.yahoo.com/v8/finance/chart/BTC-USD?interval=1d&range=10d`), styled with the locally installed **Pixeloid Mono** and **Pixeloid Sans** fonts.

## Features
- Shows `₿ $<price>` and a grayscale 1-day (24h) sparkline graph (sized to match the displayed price width) directly in the GNOME Shell top bar using **Pixeloid Mono**.
- Applies **Pixeloid Sans** (and **Pixeloid Mono** for monospace areas) across the entire GNOME Shell UI (top bar, overview, menus, quick settings, notifications, dialogs) while enabled; disabling the extension automatically restores the default GNOME Shell font.
- Dropdown menu styled with **Pixeloid Sans** and **Pixeloid Mono**:
  - Current BTC/USD price and 24h percentage change
  - 24h Low / High range
  - Last updated timestamp (or error status)
  - Live **Font Size** controls — `-` / `+` for the top-panel ticker (`9px`–`36px`) and a **Menu** text size slider (`9px`–`36px`), also available in Extension Preferences (`gnome-extensions prefs btc-price-ticker@local`), persisted via GSettings
  - **Show Decimals** toggle/checkbox (in both the dropdown menu and Extension Preferences) to show or hide cents, persisted via GSettings
  - **Show ₿ / $** toggle/checkbox to show or hide the Bitcoin and dollar glyphs in the top bar (keeping the dropdown menu unchanged), persisted via GSettings
  - Selectable **Refresh Interval** (`15s`, `30s`, `1m`, `5m`, `15m`, `30m`), persisted via GSettings
  - **Refresh Now** manual refresh action

## Installation

```bash
./install.sh
```

Or install using `gnome-extensions`:

```bash
glib-compile-schemas schemas/
gnome-extensions pack --force --extra-source=stylesheet.css
gnome-extensions install --force btc-price-ticker@local.shell-extension.zip
```

> **Note (Wayland):** Newly installed extensions require logging out and logging back in once before GNOME Shell recognizes them. After logging back in, enable it with:
>
> ```bash
> gnome-extensions enable btc-price-ticker@local
> ```

## Verification / Logs

To view extension logs:
```bash
journalctl /usr/bin/gnome-shell -f | grep -i btc
```
