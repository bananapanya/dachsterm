# dmgbuild settings for the macOS installer window, run by scripts/build-dmg.sh. dmgbuild writes
# the window's .DS_Store itself: Finder on recent macOS drops the icon size, arrangement and
# background that an AppleScript sets. The icon positions must match the background drawn by
# scripts/generate-dmg-background.mjs.
import os.path

app = defines['app']
here = os.path.dirname(os.path.abspath(defines['settings']))

format = 'UDZO'
files = [app]
symlinks = {'Applications': '/Applications'}
icon = os.path.join(here, '..', 'icons', 'icon.icns')
background = os.path.join(here, 'background.tiff')

# The bounds include the title bar and the status bar Finder on macOS 27 shows even with
# show_status_bar off, so the 660x400-point background clears both.
window_rect = ((200, 120), (660, 462))
default_view = 'icon-view'
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
icon_size = 128
text_size = 13
arrange_by = None
icon_locations = {os.path.basename(app): (170, 190), 'Applications': (490, 190)}
