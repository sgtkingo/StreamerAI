# Viewer profiles and accounts

StreamerAI has up to five viewer profiles per account. Profile
selection is a landing screen with five medallion slots. Choosing a profile
scopes Home, discovery, Library and History to its ID. Creating a profile does
not overwrite the original `default` viewer. A newly created profile opens
onboarding immediately; if setup is interrupted, selecting its medallion
resumes onboarding. On a fresh installation the first viewer sees onboarding
before the profile chooser. The profile record is stored in
the existing SQLite `profiles` table; playback-language, taste and appearance
settings use its `preferences_json` field, including a per-profile completion
marker. No separate appearance table or database migration is required.

The avatar menu opens Settings, Preferences, My account and Statistics.
Switch profile locks the current profile and returns to the chooser. Sign out
revokes the account session separately. Optional profile PINs are enforced by
the home server. Google account login, QR/code pairing, shared account
connections, migrations and transfers are described in [ACCOUNTS.md](ACCOUNTS.md).
The existing trusted local deployment remains available when cloud accounts
are disabled. Photo uploads remain a placeholder.

New profile PINs contain exactly four digits. Onboarding offers an optional
PIN with a numeric keypad and confirmation; the profile unlock dialog accepts
the keypad or a physical keyboard and submits automatically after four digits.
PINs can be changed or removed in Settings.

Settings saves interface locale, appearance and playback language/subtitle
preferences per viewer. The player prefers the configured primary audio,
then secondary audio, then the first track. When automatic subtitles are
enabled it selects matching embedded text subtitles according to the chosen
audio track. Preferences saves genres and a free-form taste prompt.

Open **Audio & subtitles** on a movie or series to change either choice for
this profile on the home server. The choice applies to every episode and
device using that profile. **Profile default** follows later profile changes.
**Use profile defaults** removes both choices. With a specific subtitle
language, the player tries embedded text tracks and then matching subtitle
files from the playback manifest. **Off** disables automatic subtitles for
this title. When the selected audio is missing, the usual profile order applies.

The onboarding profile step includes playback-language settings, the full theme
selection and independent weather/lighting previews. Appearance changes preview
the full onboarding immediately; completing setup saves them on that viewer,
while canceling removes the preview and restores the
saved appearance. Running onboarding again from Settings edits the selected
profile and preserves its separate taste prompt. Connections and encrypted
provider credentials are shared by the account's profiles on this installation;
new-profile onboarding reuses them automatically.

## Appearance and device context

Every profile exposes `appearance: { mode, ambientMotion, optimizePerformance, seasonalMode,
weatherOverride, daylightOverride }`. New and missing preferences default to
`{ "mode": "auto", "ambientMotion": true, "optimizePerformance": false, "seasonalMode": "auto",
"weatherOverride": "auto", "daylightOverride": "auto" }`.
Modes are `auto`, `cinematic`, `spring`, `summer`, `autumn`, `winter`,
`christmas` and `new-year`; the mode union remains backward compatible.
`seasonalMode` remembers the last non-Cinematic mode. Older records with a pinned
mode infer that remembered choice.

The top-bar control beside the medallion and the chooser offer only **Seasonal**
and **Cinematic**. Seasonal uses the remembered seasonal choice; toggling
Cinematic preserves that choice and the weather/lighting preferences. Settings
provides the detailed automatic/season/holiday selector, weather choices
`auto`, `clear`, `cloudy`, `fog`, `rain`, `snow`, `storm`, and lighting choices
`auto`, `day`, `night`. Manual weather is a visual override and works without a
location, forecast or geolocation permission. It does not change actual weather
observations, the device clock or the selected timezone.

**Fix current appearance** captures the resolved season, weather effect and
day/night as explicit choices. A neutral weather effect is stored as `clear`.
These three axes then stay fixed across calendar and forecast changes, without
storing a separate theme snapshot. **Use automatic settings** resets all three
axes to `auto` and resumes calendar/weather/daylight composition. Changes save
immediately through partial profile PATCHes. Updating one axis preserves the
other axes, a disabled `ambientMotion` setting and unrelated JSON preferences.
Failed saves retain an acknowledged baseline and a retry action; changes are
serialized and responses for a departed profile do
not replace the current viewer's appearance.

The chooser has a separate browser record containing only its last successfully
applied appearance, without a profile ID or other profile data. Choosing a
viewer activates the saved profile preference; leaving the viewer returns to
the chooser record. Other tabs reconcile device changes and invalidate the
affected profile after acknowledged appearance writes.

Time autodetection, IANA timezone, advancing manual-clock anchor, weather
enablement and coarse location are device context in a validated versioned
browser record. They are not inherited from the server timezone or copied from
another viewer. The manual clock changes the appearance clock, never server
time, playback timing, release eligibility, cache freshness or stored History
instants. Visible History timestamps use the chosen display zone.

Weather starts disabled and requires city selection or an explicit one-shot
location action. Coordinates are rounded to two decimal places before storage
and requests. Clearing weather removes location and the cached snapshot from
the device. Without automatic weather, Seasonal still combines calendar season
and local day/night, or uses the selected visual overrides. Christmas includes
colorful lights and decorative snow; New Year's Eve includes bounded fireworks
and decorative snow. Festive snow is decoration and does not imply measured
snowfall.

Seasonal weather moves when **Ambient motion** is on and **Optimize for speed
and smoothness** is off. Optimization pauses theme effects only. Playback and
hidden tabs also pause the background until the viewer returns.

When the system requests reduced motion, the background stays still by default.
To animate the theme, select **Allow theme animations on this device** in
Appearance. This option only appears when system motion reduction is active
and the profile allows animation. The exception stays on the device and applies
to all profiles there. Other interface animations keep following system settings.

Cinematic retains the previous appearance and stops ambient
animation and recurring weather requests. See
[`ADAPTIVE_THEMES_PLAN.md`](ADAPTIVE_THEMES_PLAN.md) for composition, clock and
rendering details.
