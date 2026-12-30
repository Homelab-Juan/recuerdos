// The photo, GIF or video of a custom exercise, the photos and videos of a
// logged workout and the form video of one set (set-videos.js), as the state
// holds them.
//
// The state never carries the bytes, only a MediaRef of a few hundred bytes.
// The bytes live in the device's local media store and, signed in, on the
// server. A ref comes from outside whenever a state does: another device, a
// backup file, a plan file, a hand-edited profile. So nothing trusts one as it
// stands: normalizeMediaRef() is the gate every reader goes through, and
// anything it refuses is shown as "no media".
package opengym

import (
	"math"
	"regexp"
)

// mediaHashRE is media-refs.js HASH_RE.
var mediaHashRE = regexp.MustCompile(`^[0-9a-f]{64}$`)

// mediaMime is one entry of media-refs.js MEDIA_MIMES.
type mediaMime struct {
	kind     string
	category string
	ext      string
	playExt  string
}

// mediaMimes is media-refs.js MEDIA_MIMES: the eight types that are ever
// stored.
var mediaMimes = map[string]mediaMime{
	"image/jpeg":      {kind: "image", category: "still", ext: "jpg", playExt: "jpg"},
	"image/png":       {kind: "image", category: "still", ext: "png", playExt: "png"},
	"image/webp":      {kind: "image", category: "still", ext: "webp", playExt: "webp"},
	"image/gif":       {kind: "gif", category: "still", ext: "gif", playExt: "gif"},
	"video/mp4":       {kind: "video", category: "video", ext: "mp4", playExt: "mp4"},
	"video/quicktime": {kind: "video", category: "video", ext: "mov", playExt: "mp4"},
	"video/webm":      {kind: "video", category: "video", ext: "webm", playExt: "webm"},
	// A sound of one's own for the rest timer: always the WAV this app wrote.
	// Its width and height are 1: it has none, and the shape stays the same.
	"audio/wav": {kind: "audio", category: "audio", ext: "wav", playExt: "wav"},
}

// posterMimes is media-refs.js POSTER_MIMES: a poster is always a still this
// app encoded itself, so only the two formats the encoder writes.
var posterMimes = map[string]bool{"image/webp": true, "image/jpeg": true}

// mediaCodecs is media-refs.js CODECS.
var mediaCodecs = []string{"avc1", "hvc1", "av01", "vp09", "vp8", "vp9", "other"}

// media limits (media-refs.js).
const (
	mediaMB      = 1024 * 1024
	mediaMaxSize = 200 * mediaMB
	mediaMaxEdge = 16384
	mediaMaxDur  = 3600
	mediaMaxURL  = 2048
)

// mediaRef is a normalised media-refs.js MediaRef: the shape every reader
// goes through.
type mediaRef struct {
	Kind     string
	Hash     string
	Mime     string
	Size     float64
	Width    float64
	Height   float64
	Dur      float64
	HasDur   bool
	Codecs   string
	HasCodec bool
	Poster   map[string]any
	At       float64
	Local    bool
}

// cleanPoster is media-refs.js cleanPoster: a malformed poster is dropped on
// its own; the main file still stands.
func cleanPoster(p any) map[string]any {
	pm := objOf(p)
	if pm == nil {
		return nil
	}
	h, _ := pm["hash"].(string)
	if !mediaHashRE.MatchString(h) {
		return nil
	}
	mime, _ := pm["mime"].(string)
	if !posterMimes[mime] {
		return nil
	}
	if !intIn(pm["size"], 1, mediaMaxSize) || !intIn(pm["width"], 1, mediaMaxEdge) || !intIn(pm["height"], 1, mediaMaxEdge) {
		return nil
	}
	return map[string]any{"hash": h, "mime": mime, "size": pm["size"], "width": pm["width"], "height": pm["height"]}
}

// normalizeMediaRef is media-refs.js normalizeMediaRef: a well-formed
// MediaRef, rebuilt from its known fields only, or nil. Nil means "no media"
// to every reader: a bad hash, a mime outside the allowlist or one that does
// not match `kind`, a size outside 1 B..200 MB, a dimension outside 1..16384,
// a length outside 0..3600 s, or a codec nobody knows.
func normalizeMediaRef(ref any) *mediaRef {
	rm := objOf(ref)
	if rm == nil {
		return nil
	}
	kind, _ := rm["kind"].(string)
	mime, _ := rm["mime"].(string)
	typ, ok := mediaMimes[mime]
	if !ok || kind != typ.kind {
		return nil
	}
	h, _ := rm["hash"].(string)
	if !mediaHashRE.MatchString(h) {
		return nil
	}
	if !intIn(rm["size"], 1, mediaMaxSize) || !intIn(rm["width"], 1, mediaMaxEdge) || !intIn(rm["height"], 1, mediaMaxEdge) {
		return nil
	}
	out := &mediaRef{
		Kind: kind, Hash: h, Mime: mime,
		Size: num0(rm["size"]), Width: num0(rm["width"]), Height: num0(rm["height"]),
	}
	if rm["dur"] != nil {
		d, dok := num(rm["dur"])
		if !dok || d != d || math.IsInf(d, 0) || d < 0 || d > mediaMaxDur {
			return nil
		}
		out.Dur = jsRound(d*10) / 10
		out.HasDur = true
	}
	if rm["codec"] != nil {
		codec, cok := rm["codec"].(string)
		found := false
		if cok {
			for _, c := range mediaCodecs {
				if c == codec {
					found = true
					break
				}
			}
		}
		if kind != "video" || !found {
			return nil
		}
		out.Codecs = codec
		out.HasCodec = true
	}
	if poster := cleanPoster(rm["poster"]); poster != nil {
		out.Poster = poster
	}
	at := num0(rm["at"])
	if at > 0 && at == at && !math.IsInf(at, 0) {
		out.At = math.Round(at)
	}
	if rm["local"] == true {
		out.Local = true
	}
	return out
}

// mediaOf is media-refs.js mediaOf: the media of a custom exercise as it may
// be shown, or nil.
func mediaOf(ex any) *mediaRef {
	em := objOf(ex)
	if em == nil || em["media"] == nil {
		return nil
	}
	return normalizeMediaRef(em["media"])
}

// workoutMediaMax is media-refs.js WORKOUT_MEDIA_MAX: how many photos and
// videos one logged workout keeps.
const workoutMediaMax = 6

// workoutMediaOf is media-refs.js workoutMediaOf: the photos and videos of a
// logged workout as they may be shown: each passes normalizeMediaRef, a file
// listed twice shows once, and never more than `max`. Oldest first, the order
// they were added in. A reading, never a rewrite.
func workoutMediaOf(w any, max ...int) []map[string]any {
	limit := workoutMediaMax
	if len(max) > 0 {
		limit = max[0]
	}
	wm := objOf(w)
	var raw []any
	if wm != nil {
		raw = listOf(wm["media"])
	}
	if raw == nil {
		return nil
	}
	out := []map[string]any{}
	seen := map[string]bool{}
	for _, r := range raw {
		m := normalizeMediaRef(r)
		if m == nil || seen[m.Hash] {
			continue
		}
		seen[m.Hash] = true
		out = append(out, map[string]any{
			"kind": m.Kind, "hash": m.Hash, "mime": m.Mime,
			"size": m.Size, "width": m.Width, "height": m.Height,
			"at": m.At,
		})
		if m.HasDur {
			out[len(out)-1]["dur"] = m.Dur
		}
		if m.HasCodec {
			out[len(out)-1]["codec"] = m.Codecs
		}
		if m.Poster != nil {
			out[len(out)-1]["poster"] = m.Poster
		}
		if m.Local {
			out[len(out)-1]["local"] = true
		}
		if len(out) >= limit {
			break
		}
	}
	return out
}
