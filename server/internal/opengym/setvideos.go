// Your own form video of one set (v1.4.4): filmed with the phone's camera or
// picked from its videos while the set is on screen, kept with that set, shown
// beside it, and lined up per exercise so two dates can be watched side by
// side.
//
// Nothing new under the hood, like a workout's photos: a set's `media` is a
// list of the same MediaRefs, made by the same ingest, kept in the same local
// store, uploaded by the same sync. The list sits on the set row itself
// (set.media = [ref]), so it goes wherever the row goes. A copied set does not
// bring it along.
//
// They are the owner's own: no Coach payload, MCP tool (get_workout says how
// many, nothing more), share card, Wrapped, PDF, plan file or CSV reads
// `media`.
package opengym

// setVideoMax is set-videos.ts SET_VIDEO_MAX: one video per set: filming the
// set again replaces it.
const setVideoMax = 1

// workoutSetVideosMax is set-videos.ts WORKOUT_SET_VIDEOS_MAX: set videos one
// workout keeps, all its sets together. Every ref rides in the synced state
// (about 300 bytes each) and each is up to the server's video cap, so the list
// is bounded like everything else stored.
const workoutSetVideosMax = 24

// phoneVideoSec is set-videos.ts PHONE_VIDEO_SEC: the local-mode length cap,
// the server's default.
const phoneVideoSec = 60

// setVideoOf is set-videos.ts setVideoOf: the set's video, or nil.
func setVideoOf(set any) *mediaRef {
	vs := setVideosOf(set)
	if len(vs) > 0 {
		return vs[0]
	}
	return nil
}

// setVideosOf is set-videos.ts setVideosOf: the form videos of one set as they
// may be shown: normalised, videos only, each file once, at most SET_VIDEO_MAX.
// A reading; the row keeps whatever this leaves out.
func setVideosOf(set any) []*mediaRef {
	sm := objOf(set)
	if sm == nil {
		return nil
	}
	var out []*mediaRef
	seen := map[string]bool{}
	for _, r := range listOf(sm["media"]) {
		m := normalizeMediaRef(r)
		if m == nil || m.Kind != "video" || seen[m.Hash] {
			continue
		}
		seen[m.Hash] = true
		out = append(out, m)
		if len(out) >= setVideoMax {
			break
		}
	}
	return out
}

// workoutSetVideo is one of set-videos.ts workoutSetVideos' results.
type workoutSetVideo struct {
	Entry int
	Set   int
	ExID  string
	M     *mediaRef
}

// workoutSetVideos is set-videos.ts workoutSetVideos: every set video of a
// workout (saved, or the session in progress), in the order of its rows, at
// most WORKOUT_SET_VIDEOS_MAX.
func workoutSetVideos(w any) []workoutSetVideo {
	var out []workoutSetVideo
	wm := objOf(w)
	if wm == nil {
		return out
	}
	for ei, eItem := range listOf(wm["entries"]) {
		e := objOf(eItem)
		if e == nil {
			continue
		}
		for si, sItem := range listOf(e["sets"]) {
			m := setVideoOf(sItem)
			if m != nil && len(out) < workoutSetVideosMax {
				out = append(out, workoutSetVideo{Entry: ei, Set: si, ExID: str(e["id"]), M: m})
			}
		}
	}
	return out
}

// setVideoCount is set-videos.ts setVideoCount: how many set videos a workout
// has: the one number the MCP server is told.
func setVideoCount(w any) int { return len(workoutSetVideos(w)) }
