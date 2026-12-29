# The desktops of Linux without a monitor and without a graphics card, all in one image.
FROM archlinux:latest
RUN pacman -Syu --noconfirm --needed xorg-server-xvfb xorg-xprop xorg-xwininfo xorg-xinput xorg-xwayland openbox picom xdotool imagemagick wmctrl ffmpeg dbus mesa vulkan-swrast ttf-dejavu nodejs npm python python-gobject chromium gtk3 nss alsa-lib && yes | pacman -Scc >/dev/null
RUN pacman -S --noconfirm --needed gnome-shell mutter pipewire wireplumber adwaita-icon-theme gsettings-desktop-schemas gnome-session && yes | pacman -Scc >/dev/null
RUN pacman -S --noconfirm --needed kwin kscreen layer-shell-qt spectacle breeze plasma-workspace && yes | pacman -Scc >/dev/null
RUN pacman -S --noconfirm --needed sway hyprland labwc grim wf-recorder foot gtk4-layer-shell wayland-utils wtype swaybg gcc pkgconf wayland wayland-protocols && yes | pacman -Scc >/dev/null
# docker does not run a program that asks for a capability the container has not got
RUN for f in $(getcap -r /usr/bin | cut -d' ' -f1); do setcap -r $f; done
RUN useradd -m -u 1000 paper && mkdir -p /run/user/1000 && chown paper /run/user/1000 && chmod 700 /run/user/1000
RUN pacman -Sy --noconfirm --needed plasma-wayland-protocols wlr-protocols python-dbusmock && yes | pacman -Scc >/dev/null
COPY inside/press.c /tmp/press/
RUN cd /tmp/press && for p in fake-input:/usr/share/plasma-wayland-protocols/fake-input.xml virtual-pointer:/usr/share/wlr-protocols/unstable/wlr-virtual-pointer-unstable-v1.xml; do \
  wayland-scanner client-header "${p#*:}" "${p%%:*}.h" && wayland-scanner private-code "${p#*:}" "${p%%:*}.c"; done && \
  gcc -o /usr/local/bin/press-wayland *.c -lwayland-client
COPY inside/desk inside/press inside/shot inside/film /usr/local/bin/
WORKDIR /home/paper
