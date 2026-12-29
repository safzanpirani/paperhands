// press X Y [move|down|up]: the pointer of a Wayland desktop without a monitor. KWin lets a program do this through its own protocol, wlroots and Hyprland through theirs.
#include <linux/input-event-codes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <wayland-client.h>
#include "fake-input.h"
#include "virtual-pointer.h"

static struct org_kde_kwin_fake_input *fake;
static struct zwlr_virtual_pointer_manager_v1 *manager;
static struct wl_seat *seat;

static void found(void *data, struct wl_registry *registry, uint32_t name, const char *what, uint32_t version) {
  if (!strcmp(what, org_kde_kwin_fake_input_interface.name)) fake = wl_registry_bind(registry, name, &org_kde_kwin_fake_input_interface, 3);
  if (!strcmp(what, zwlr_virtual_pointer_manager_v1_interface.name)) manager = wl_registry_bind(registry, name, &zwlr_virtual_pointer_manager_v1_interface, 1);
  if (!strcmp(what, wl_seat_interface.name)) seat = wl_registry_bind(registry, name, &wl_seat_interface, 1);
}
static void lost(void *data, struct wl_registry *registry, uint32_t name) {}

int main(int n, char **said) {
  if (n < 3) return fprintf(stderr, "press X Y [move|down|up]\n"), 2;
  int x = atoi(said[1]), y = atoi(said[2]);
  const char *how = n > 3 ? said[3] : "";
  int down = strcmp(how, "move") && strcmp(how, "up"), up = strcmp(how, "move") && strcmp(how, "down");
  const char *size = getenv("RIG_SIZE");
  int width = 1280, height = 800;
  if (size) sscanf(size, "%dx%d", &width, &height);

  struct wl_display *display = wl_display_connect(NULL);
  if (!display) return perror("wayland"), 1;
  static const struct wl_registry_listener listen = {found, lost};
  wl_registry_add_listener(wl_display_get_registry(display), &listen, NULL);
  wl_display_roundtrip(display);

  struct zwlr_virtual_pointer_v1 *pointer = manager ? zwlr_virtual_pointer_manager_v1_create_virtual_pointer(manager, seat) : NULL;
  if (fake) {
    org_kde_kwin_fake_input_authenticate(fake, "press", "tests");
    org_kde_kwin_fake_input_pointer_motion_absolute(fake, wl_fixed_from_int(x), wl_fixed_from_int(y));
  } else if (pointer) {
    zwlr_virtual_pointer_v1_motion_absolute(pointer, 0, x, y, width, height);
    zwlr_virtual_pointer_v1_frame(pointer);
  } else
    return fprintf(stderr, "this desktop lets nobody press\n"), 1;
  wl_display_roundtrip(display);
  usleep(80000);
  for (int state = 1; state >= 0; state--) {
    if (!(state ? down : up)) continue;
    if (fake) org_kde_kwin_fake_input_button(fake, BTN_LEFT, state);
    else {
      zwlr_virtual_pointer_v1_button(pointer, 1, BTN_LEFT, state);
      zwlr_virtual_pointer_v1_frame(pointer);
    }
    wl_display_roundtrip(display);
    usleep(80000);
  }
  return 0;
}
