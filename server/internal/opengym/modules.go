// Settings → Modules (modules.js): which of the app's surfaces a profile has
// switched off. One source of truth: every view asks isOn(S, id), never
// S.modules directly. S.modules is { [id]: boolean }, only the choices someone
// made. A missing key is on, so a profile from before 1.4.4 keeps every
// surface it had. The one exception is the gym check-in, which had a switch of
// its own before (S.checkIn): until Modules decides, that one does.
package opengym

// isOn is modules.js isOn: whether module `id` is on for this profile.
// Unknown ids are on (a newer client's module). The build has no module
// switched off wholesale (modules.js keeps an `unavailable` set for that;
// this build ships every one).
func isOn(S any, id string) bool {
	v := objOf(objOf(S)["modules"])[id]
	if b, ok := v.(bool); ok {
		return b
	}
	// Before 1.4.4 the check-in had its own switch in Look & Home; it decides
	// until Modules does.
	if id == "checkin" {
		c := objOf(S)["checkIn"]
		return c == nil || c != false
	}
	return true
}
