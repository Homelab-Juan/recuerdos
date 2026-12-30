// log-workout.ts + the name-resolution half of import-csv.js: a session
// described rather than tapped through ("dumbbell curls, 12 kg, 12/12/10")
// turned into the workout the app would have saved had it been logged on the
// phone. Written for the MCP server's log_workout tool, which hands it a
// structured description an LLM read out of what the user said, and kept
// here pure and beside the writer that files it, because it decides what
// lands in the history.
//
// It follows the finish sheet (sheets.jsx finishWorkout) step for step, not
// the CSV importer: one session someone just did is the app's own kind of
// workout, so a session logged for today gets its PR badges and moves the
// confirmed weights the way Finish does, and one logged into the past is a
// backfill — badges held against the history around it (rebuildPrHistory),
// confirmed weights left alone. A common name resolves the way an import
// resolves it, to the catalogue's default variant ("shoulder press" is the
// barbell one), and the reply says which; what it does not do is pick between
// names the catalogue spells alike or invent an exercise: those come back as
// a problem to put to the user instead of a workout filed under the wrong
// lift.
package opengym

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

/* ---------- limits ---------- */

// logLimits is log-workout.ts LOG_LIMITS: the importer's bounds
// (import-csv.js MAX_KG / MAX_REPS) — nobody lifts 2 t or does 1,000 reps.
const (
	logMaxKg          = 2000.0
	logMaxReps        = 1000.0
	logMaxSec         = 6 * 3600.0
	logMaxSets        = 50
	logMaxExercises   = 40
	logMaxDurationMin = 24 * 60.0
	logMaxCardioMin   = 360.0
	logMaxKmh         = 60.0
	logMaxIncline     = 40.0
)

// logBodyParts is log-workout.ts BODY_PARTS: the body parts a described session
// may put an exercise under.
var logBodyParts = []string{"back", "cardio", "chest", "lower arms", "lower legs", "neck", "shoulders", "upper arms", "upper legs", "waist"}

// customNameMax is log-workout.ts CUSTOM_NAME_MAX: the longest name a user's
// own exercise is made with, here and in the routine tools.
const customNameMax = 80

// minRoomMS is log-workout.ts MIN_ROOM_MS: the least a "just did" squeezed in
// after today's last session lasts.
const minRoomMS = int64(5 * 60000)

// entryNoteMax is the longest an exercise's note of the day runs (the
// finish sheet's own bound); workoutNameMax/workoutNoteMax the session's.
const (
	entryNoteMax   = 280
	workoutNameMax = 80
	workoutNoteMax = 500
	descMax        = 1000
)

var isoDateRE = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
var hhmmRE = regexp.MustCompile(`^([01]\d|2[0-3]):([0-5]\d)$`)

/* ---------- ids and name keys (import-csv.js) ---------- */

// importId is import-csv.js importId: the id of what an import (or a
// description) makes, from what it is rather than at random — the same file
// imported on two devices before they synced made every session and custom
// exercise twice, and the merge, which unites by id, kept both. cyrb53, 53
// bits, base 36. The text is the description's own JSON, so the same call
// made again — its answer lost to a timeout, a client retrying — names the
// same workout.
func importId(prefix, text string) string {
	h1, h2 := uint32(0xdeadbeef), uint32(0x41c6ce57)
	for _, ch := range utf16.Encode([]rune(text)) {
		h1 = (h1 ^ uint32(ch)) * 2654435761
		h2 = (h2 ^ uint32(ch)) * 1597334677
	}
	h1 = (h1^(h1>>16))*2246822507 ^ (h2^(h2>>13))*3266489909
	h2 = (h2^(h2>>16))*2246822507 ^ (h1^(h1>>13))*3266489909
	v := uint64(h2&2097151)*4294967296 + uint64(h1)
	return prefix + strconv.FormatUint(v, 36)
}

var collapseSpaceRE = regexp.MustCompile(`\s+`)

// nameKey is import-csv.js nameKey: a name read for comparing — case and
// run of spaces folded, so "Dumbbell  Curl" and "dumbbell curl" are one.
func nameKey(v any) string {
	return strings.TrimSpace(collapseSpaceRE.ReplaceAllString(strings.ToLower(str(v)), " "))
}

/* ---------- wordsOf + the synonym rules (import-csv.js) ---------- */

type synRule struct {
	re *regexp.Regexp
	to string
}

// synRules is import-csv.js SYN, in order: abbreviations and plurals folded
// to the dataset's own words before the bag comparison. 'smith machine'
// first: the generic machine→lever rule would otherwise eat the word and
// leave 'smith lever', which matches no entry.
var synRules = []synRule{
	{regexp.MustCompile(`\bbb\b`), "barbell"},
	{regexp.MustCompile(`\bdb\b`), "dumbbell"},
	{regexp.MustCompile(`\bkb\b`), "kettlebell"},
	{regexp.MustCompile(`\bohp\b`), "overhead press"},
	{regexp.MustCompile(`\bbw\b`), "body weight"},
	{regexp.MustCompile(`\bbodyweight\b`), "body weight"},
	{regexp.MustCompile(`\bsmith machine\b`), "smith"},
	{regexp.MustCompile(`\bmachine\b`), "lever"},
	{regexp.MustCompile(`\bez bar\b`), "ez barbell"},
	{regexp.MustCompile(`\bpull ups?\b`), "pull up"},
	{regexp.MustCompile(`\bchin ups?\b`), "chin up"},
	{regexp.MustCompile(`\bpush ups?\b`), "push up"},
	{regexp.MustCompile(`\bsit ups?\b`), "sit up"},
	{regexp.MustCompile(`\bdips?\b`), "dip"},
	{regexp.MustCompile(`\braises?\b`), "raise"},
	{regexp.MustCompile(`\bcurls?\b`), "curl"},
	{regexp.MustCompile(`\bpresses\b`), "press"},
	{regexp.MustCompile(`\bextensions?\b`), "extension"},
	{regexp.MustCompile(`\bcables?\b`), "cable"},
	{regexp.MustCompile(`\bseated\b`), "seated"},
	{regexp.MustCompile(`\bassisted\b`), "assisted"},
}

// fillerWords is import-csv.js FILLER: words that say nothing about which
// exercise this is, so they shouldn't stop a match.
var fillerWords = map[string]bool{
	"the": true, "a": true, "with": true, "and": true, "v": true,
	"variation": true, "version": true, "pulley": true, "weighted": true,
}

var unwrapBracketRE = regexp.MustCompile(`[()[\]]`)
var keepAlnumRE = regexp.MustCompile(`[^a-z0-9]+`)

// wordsOf is import-csv.js wordsOf: the name as a bag of comparable words.
// Parentheses are unwrapped rather than dropped: "Bench Press (Barbell)"
// carries its equipment in there, and the dataset writes that as "barbell
// bench press".
func wordsOf(name any) []string {
	k := strings.ToLower(str(name))
	k = unwrapBracketRE.ReplaceAllString(k, " ")
	k = keepAlnumRE.ReplaceAllString(k, " ")
	k = strings.TrimSpace(k)
	for _, r := range synRules {
		k = r.re.ReplaceAllString(k, r.to)
	}
	var out []string
	for _, w := range strings.Split(k, " ") {
		if w != "" && !fillerWords[w] {
			out = append(out, w)
		}
	}
	return out
}

func sortedWords(w []string) []string {
	out := append([]string{}, w...)
	sort.Strings(out)
	return out
}

/* ---------- the catalogue index (import-csv.js buildIndex/aliasIndex) ---------- */

type exIdxEntry struct {
	id  string
	set map[string]bool
	n   int
	k   string // the sorted word bag
}

type exIndex struct {
	exact map[string]string // sorted bag -> first catalogue id spelling it
	all   []exIdxEntry
}

var (
	indexOnce  sync.Once
	indexValue *exIndex
)

func buildIndex() *exIndex {
	indexOnce.Do(func() {
		idx := &exIndex{exact: map[string]string{}, all: []exIdxEntry{}}
		for _, ex := range catalogueRows {
			w := wordsOf(ex.Name)
			k := strings.Join(sortedWords(w), " ")
			if _, ok := idx.exact[k]; !ok {
				idx.exact[k] = ex.ID
			}
			set := make(map[string]bool, len(w))
			for _, word := range w {
				set[word] = true
			}
			idx.all = append(idx.all, exIdxEntry{id: ex.ID, set: set, n: len(w), k: k})
		}
		indexValue = idx
	})
	return indexValue
}

type aliasEntry struct {
	name string
	id   string
}

// aliasEx is import-csv.js ALIAS_EX: curated names people actually log,
// mapped by hand to the dataset id they mean. Other apps let you name a lift
// "Bench Press"; the dataset only has qualified names like "barbell bench
// press". Word-overlap alone can't resolve that — "bench press" sits inside
// thirty-three entries — and where it *is* unique it tends to be wrong,
// happily resolving "Squat" to "weighted squat" and "Leg Press" to "smith
// leg press". The convention is that an unqualified name means the canonical
// barbell version. Extending this table is the intended way to improve
// accuracy. Order is the table's own (a repeated bag keeps the later entry),
// as `for...in` does.
var aliasEx = []aliasEntry{
	{"bench press", "0025"}, {"barbell bench press", "0025"}, {"flat bench press", "0025"}, {"flat barbell bench press", "0025"},
	{"incline bench press", "0047"}, {"decline bench press", "0033"},
	{"close grip bench press", "0030"}, {"close-grip bench press", "0030"},
	{"squat", "0043"}, {"back squat", "0043"}, {"barbell squat", "0043"}, {"front squat", "0042"},
	{"deadlift", "0032"}, {"romanian deadlift", "0085"}, {"rdl", "0085"}, {"sumo deadlift", "0117"},
	{"lat pulldown", "2330"}, {"lat pull down", "2330"}, {"pulldown", "2330"},
	// Strong names the equipment in brackets; the bag with "cable" in it missed
	// the alias above and fell to five near ties, so the most common pulldown
	// arrived as a new exercise of your own.
	{"lat pulldown (cable)", "2330"}, {"lat pulldown (machine)", "0579"},
	{"shrug", "0095"}, {"shrugs", "0095"},
	{"overhead press", "0091"}, {"military press", "0091"}, {"shoulder press", "0091"}, {"ohp", "0091"},
	{"barbell row", "0027"}, {"bent over row", "0027"}, {"bent-over row", "0027"},
	{"dumbbell row", "0292"}, {"one arm dumbbell row", "0292"},
	{"leg curl", "0586"}, {"lying leg curl", "0586"}, {"seated leg curl", "0599"},
	{"leg press", "0739"}, {"leg extension", "0585"},
	{"calf raise", "1372"}, {"standing calf raise", "1372"}, {"seated calf raise", "0088"},
	{"lateral raise", "0334"}, {"side raise", "0334"}, {"reverse fly", "0348"}, {"rear delt fly", "0348"},
	{"bicep curl", "0294"}, {"biceps curl", "0294"}, {"dumbbell curl", "0294"},
	{"preacher curl", "0070"}, {"barbell curl", "0031"},
	{"tricep pushdown", "0241"}, {"triceps pushdown", "0241"}, {"pushdown", "0241"},
	{"skullcrusher", "0060"}, {"skull crusher", "0060"}, {"lying triceps extension", "0061"},
	{"lunge", "0054"}, {"lunges", "0054"}, {"cable crossover", "1269"}, {"cable cross over", "1269"},
	{"goblet squat", "1760"}, {"dumbbell goblet squat", "1760"}, {"kettlebell goblet squat", "0534"},
	// Reported in issue #74: these come out of Hevy under names no word-overlap
	// can reach, so they landed as custom exercises. The catalogue's cardio
	// vocabulary is thin (29 of 1,324 entries), so each of these is the *only*
	// candidate rather than the best of several.
	{"treadmill", "3666"}, {"treadmill walk", "3666"}, {"treadmill run", "3666"},
	{"cycling", "2331"}, {"cross trainer", "2331"}, {"elliptical", "2141"},
	{"stationary bike", "2138"}, {"exercise bike", "2138"}, {"stepmill", "2311"},
	// The catalogue has only band Pallof presses, so a cable one resolves to
	// the band entry: same movement, wrong equipment label, which beats leaving
	// it uncategorised.
	{"pallof press", "0979"}, {"cable pallof press", "0979"}, {"vertical pallof press", "1015"},
	{"cable core pallof press", "0979"}, {"core pallof press", "0979"},
	// Hevy's own vocabulary, from a real export. Hevy writes the equipment in
	// parentheses and uses "bicep"/"chest fly"/"reverse fly" where the dataset
	// says "biceps"/"fly"/"reverse fly", so these are near-misses the
	// word-bag cannot close on its own.
	{"bicep curl (dumbbell)", "0294"}, {"bicep curl (cable)", "0868"}, {"bicep curl (barbell)", "0031"},
	{"chest fly (dumbbell)", "0308"}, {"chest fly (machine)", "0596"}, {"butterfly (pec deck)", "0596"},
	{"incline chest fly (dumbbell)", "0319"}, {"cable fly crossovers", "1269"},
	{"rear delt reverse fly (dumbbell)", "0383"}, {"rear delt reverse fly (machine)", "0602"},
	{"chest supported reverse fly (dumbbell)", "0383"},
	{"bench press (smith machine)", "0748"}, {"overhead press (smith machine)", "0766"},
	{"hack squat (machine)", "0743"}, {"iso-lateral row (machine)", "0571"},
	{"seated cable row - bar grip", "0218"}, {"reverse grip lat pulldown (cable)", "0673"},
	{"single arm lateral raise (cable)", "0192"}, {"plate front raise", "0310"},
	{"back extension (weighted hyperextension)", "0573"},
	{"behind the back bicep wrist curl (barbell)", "0104"},
	// A face pull is a rope rear-delt row; the dataset has no entry under that name.
	{"face pull", "0203"},
	// More Hevy titles from a real export (906 workouts). The first group
	// arrived as custom exercises; the second the word-bag did resolve, but to
	// a neighbour: an alternating floor press, a side-plank clamshell, a
	// single-leg deadlift on a bench.
	{"lu raises", "10858"}, {"dumbbell squeeze press", "3681"}, {"triceps kickback (dumbbell)", "0333"},
	{"single arm lat pulldown", "1204"}, {"lateral band walks", "6607"}, {"frog pumps (dumbbell)", "3182"},
	{"rear delt reverse fly (cable)", "0225"},
	{"single arm cross cable extension", "8614"}, {"bayesian curl", "2656"},
	{"floor press (dumbbell)", "3668"}, {"clamshell", "2461"},
	{"single leg romanian deadlift (dumbbell)", "1757"},
	// Cardio again: the only candidates in a 29-entry cardio vocabulary.
	{"jumping jack", "3220"}, {"jumping jacks", "3220"}, {"battle ropes", "0128"},
	{"stair machine (steps)", "2311"}, {"stair machine", "2311"},
	// The apps added in 1.4.4 (lib/import-apps.js). Each group was checked
	// name by name against the catalogue: a word-bag miss, or a word-bag hit
	// on a neighbour, put right by hand.
	// Liftosaur: its built-in names, with the default equipment written in
	// front the way import-apps.js matches them.
	{"bench dip", "0129"}, {"crunch", "0274"}, {"cable crunch", "0175"}, {"plank", "0463"}, {"oblique crunch", "0635"},
	{"lever calf press on leg press", "1391"}, {"lever calf press on seated leg press", "2335"},
	{"dumbbell chest press", "0289"}, {"dumbbell incline chest press", "0314"}, {"flat knee raise", "8194"},
	{"lever hip abductor", "0597"}, {"lever hip adductor", "0598"}, {"pistol squat", "1759"},
	{"barbell press under", "4966"}, {"dumbbell reverse curl", "0429"}, {"dumbbell reverse grip concentration curl", "0403"},
	{"single leg hip thrust", "2071"}, {"barbell snatch pull", "0776"}, {"barbell stiff leg deadlift", "1543"},
	{"wide pull up", "1429"}, {"knee push up", "1182"}, {"hollow body hold", "1246"}, {"band shoulder pass through", "8365"},
	{"barbell power clean", "0648"}, {"ez barbell skullcrusher", "5873"}, {"dumbbell shoulder press", "0405"},
	{"dumbbell triceps extension", "0430"}, {"dumbbell tricep extension", "0430"}, {"barbell behind the neck press", "0788"},
	{"elliptical machine", "2141"},
	// Fitbod: its names as the Fitbod-to-Hevy converter maps them.
	{"single arm dumbbell tricep extension", "4343"}, {"vertical leg raise", "0826"}, {"air squats", "3948"}, {"bodyweight squat", "3948"},
	{"barbell shoulder press", "0091"}, {"seated barbell shoulder press", "0091"}, {"smith machine overhead shoulder press", "0766"},
	{"mid cable crossover fly", "1269"}, {"cable crossover fly", "1269"}, {"cable row", "0180"}, {"machine row", "1350"},
	{"hammerstrength iso row", "0571"}, {"machine fly", "0596"}, {"machine rear delt fly", "0602"}, {"machine leg press", "0739"},
	{"machine hip abductor", "0597"}, {"machine tigh abductor", "0597"}, {"machine hip adductor", "0598"},
	{"machine bench press", "0577"}, {"triceps pressdown", "0241"}, {"straight-arm pulldown", "0238"},
	{"dumbbell shoulder raise", "0334"}, {"side lateral raise", "0334"}, {"dumbbell bent over reverse fly", "0383"},
	{"lying hamstrings curl", "0586"}, {"dip", "0814"}, {"crunches", "0274"}, {"hammer curl", "0313"}, {"hammer curls", "0313"},
	// JEFIT: its names as the JEFIT-to-Hevy converter maps them.
	{"back hyperextension", "0573"}, {"hyperextensions - back extensions", "0573"},
	{"barbell ab rollout on knees", "0857"}, {"barbell ab rollout (kneeling)", "0857"}, {"barbell deep squat", "0043"},
	{"barbell tricep extension (supine)", "0060"}, {"cable mid chest crossover", "1269"}, {"cable mid chest crossovers", "1269"},
	{"cable high cross over", "1269"}, {"cable rope face pull", "0203"},
	{"cable rope tricep pushdown", "0200"}, {"cable rope triceps pushdown", "0200"}, {"cable tricep pushdown (rope)", "0200"},
	{"cable triceps pushdown", "0241"}, {"cable tricep pushdown (v-bar)", "0241"}, {"triceps pushdown v bar", "0241"},
	{"cable up right row", "0246"}, {"calf press on leg press machine", "1391"},
	{"dumbbell alternating bicep curl", "0294"}, {"dumbbell one-arm bicep curl", "0294"},
	{"dumbbell alternating hammer curl", "0313"}, {"dumbbell alternate hammer curl", "0313"}, {"dumbbell one-arm hammer curl", "0313"},
	{"dumbbell alternating incline curl", "0318"}, {"dumbbell incline bench curl", "0318"}, {"dumbbell bent-over reverse fly", "0383"},
	{"dumbbell calf raise", "0417"}, {"dumbbell decline press", "0301"}, {"dumbbell incline bench row", "0327"},
	{"dumbbell palm in bent-over row", "0293"}, {"dumbbell seated side lateral raise", "0396"}, {"dumbbell side lateral raise", "0334"},
	{"dumbbell shoulder shrug", "0406"}, {"dumbbell step ups", "0431"}, {"elliptical training", "2141"},
	{"leverage machine iso row", "0571"}, {"machine iso lateral high row", "0581"},
	{"machine assisted pull up", "0017"}, {"machine assisted pull-up", "0017"}, {"machine assisted dip", "0009"},
	{"machine hip abduction", "0597"}, {"thigh abductor", "0597"}, {"machine hip adduction", "0598"}, {"thigh adductor", "0598"},
	{"machine leg curl", "0586"}, {"machine leg curl (prone)", "0586"}, {"prone leg curl", "0586"}, {"prone leg curls", "0586"},
	{"leg press machine", "0739"}, {"machine reverse flye", "0602"}, {"machine reverse flyes", "0602"},
	{"machine tricep extension", "0607"}, {"reverse grip lat pull down", "0673"}, {"weighted crunches", "0832"},
	{"cable standing curl", "0868"}, {"cable straight arm push down", "0238"}, {"leverage chest press", "0577"},
	{"machine deltoid raise", "0584"}, {"machine lat pull down", "0579"},
}

var (
	aliasOnce  sync.Once
	aliasValue map[string]string
)

func aliasIndex() map[string]string {
	aliasOnce.Do(func() {
		m := make(map[string]string, len(aliasEx))
		for _, a := range aliasEx {
			m[strings.Join(sortedWords(wordsOf(a.name)), " ")] = a.id
		}
		aliasValue = m
	})
	return aliasValue
}

/* ---------- exerciseCandidates (import-csv.js) ---------- */

// candidatesOut is exerciseCandidates's answer: the one catalogue id the
// name means, or every candidate when it names more than one, so the user
// picks. `kind` says which step answered: 'alias', 'exact', 'near', or 'none'
// (nothing close; the candidates only share a word).
type candidatesOut struct {
	id         string
	candidates []string
	kind       string
}

func uniqueCanonical(ids []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, id := range ids {
		c := canonicalExId(id)
		if !seen[c] {
			seen[c] = true
			out = append(out, c)
		}
	}
	return out
}

// exerciseCandidates is import-csv.js exerciseCandidates: what a name could
// mean, for a caller that must not guess (the MCP's log_workout). The same
// steps as matchExercise, which an import keeps using unchanged: there a near
// miss is worth a custom exercise the user can fix later; logging one session
// by name has no such fallback, so here an exact name the catalogue spells
// twice ("ez barbell spider curl" is 0454 and 1628) is a question, not an
// answer. With nothing close, the entries sharing the most words are offered
// instead.
func exerciseCandidates(name string, limit int) candidatesOut {
	if limit <= 0 {
		limit = 5
	}
	idx := buildIndex()
	w := wordsOf(name)
	if len(w) == 0 {
		return candidatesOut{}
	}
	sorted := strings.Join(sortedWords(w), " ")
	if aliased, ok := aliasIndex()[sorted]; ok {
		if _, ok := catalogueByID[aliased]; ok {
			return candidatesOut{id: canonicalExId(aliased), kind: "alias"}
		}
	}
	var exactIDs []string
	for _, c := range idx.all {
		if c.k == sorted {
			exactIDs = append(exactIDs, c.id)
		}
	}
	exact := uniqueCanonical(exactIDs)
	if len(exact) == 1 {
		return candidatesOut{id: exact[0], kind: "exact"}
	}
	if len(exact) > 1 {
		return candidatesOut{candidates: exact[:min(limit, len(exact))], kind: "exact"}
	}
	q := make(map[string]bool, len(w))
	for _, word := range w {
		q[word] = true
	}
	var near []exIdxEntry
	for _, c := range idx.all {
		ok := true
		for word := range q {
			if !c.set[word] {
				ok = false
				break
			}
		}
		if ok && c.n-len(q) <= 2 {
			near = append(near, c)
		}
	}
	sort.SliceStable(near, func(i, j int) bool { return near[i].n < near[j].n })
	if len(near) > 0 {
		var closestIDs []string
		for _, c := range near {
			if c.n == near[0].n {
				closestIDs = append(closestIDs, c.id)
			}
		}
		closest := uniqueCanonical(closestIDs)
		if len(closest) == 1 {
			return candidatesOut{id: closest[0], kind: "near"}
		}
		var nearIDs []string
		for _, c := range near {
			nearIDs = append(nearIDs, c.id)
		}
		nearU := uniqueCanonical(nearIDs)
		return candidatesOut{candidates: nearU[:min(limit, len(nearU))], kind: "near"}
	}
	type sharedHit struct {
		id   string
		hits int
		n    int
	}
	var sh []sharedHit
	for _, c := range idx.all {
		hits := 0
		for _, word := range w {
			if c.set[word] {
				hits++
			}
		}
		if hits > 0 {
			sh = append(sh, sharedHit{id: c.id, hits: hits, n: c.n})
		}
	}
	sort.SliceStable(sh, func(i, j int) bool {
		if sh[i].hits != sh[j].hits {
			return sh[i].hits > sh[j].hits
		}
		return sh[i].n < sh[j].n
	})
	var sharedIDs []string
	for _, s := range sh {
		sharedIDs = append(sharedIDs, s.id)
	}
	shared := uniqueCanonical(sharedIDs)
	return candidatesOut{candidates: shared[:min(limit, len(shared))], kind: "none"}
}

/* ---------- bpFromName (import-csv.js NAME_BP) ---------- */

type nameBPRule struct {
	re *regexp.Regexp
	bp string
}

// nameBPRules is import-csv.js NAME_BP: the body part a name gives away.
// Order is the rule: the first match wins, so the specific word has to come
// before the broad one. A grip is a modifier on a row or a pulldown, never
// the movement; a wrist or reverse curl is a forearm exercise that happens to
// say "curl"; a leg curl is not an arm curl; and a Romanian or stiff-leg
// deadlift trains the legs where the conventional pull is filed under the
// back. "grip" alone still reads as forearms — last.
var nameBPRules = []nameBPRule{
	{regexp.MustCompile(`\b(wrist|forearm|forearms|reverse curl)\b`), "lower arms"},
	{regexp.MustCompile(`\b(leg curl|leg curls|hamstring curl|nordic)\b`), "upper legs"},
	{regexp.MustCompile(`\b(romanian|rdl|stiff leg|stiff legged|straight leg)\b.*\bdeadlifts?\b|\brdl\b`), "upper legs"},
	{regexp.MustCompile(`\b(curl|curls|bicep|biceps|tricep|triceps|skullcrusher|pushdown)\b`), "upper arms"},
	{regexp.MustCompile(`\bchest supported\b`), "back"}, // where the chest rests, not what it trains
	{regexp.MustCompile(`\b(bench|chest|pec|fly|flye|crossover|crossovers|dip)\b`), "chest"},
	{regexp.MustCompile(`\b(row|rows|pulldown|pullup|pull up|chin up|lat|lats|back|deadlift|deadlifts|shrug)\b`), "back"},
	{regexp.MustCompile(`\b(shoulder|delt|delts|overhead|lateral raise|front raise|face pull|press up)\b`), "shoulders"},
	{regexp.MustCompile(`\b(calf|calves)\b`), "lower legs"},
	{regexp.MustCompile(`\b(squat|lunge|leg|glute|hamstring|quad|hip thrust)\b`), "upper legs"},
	{regexp.MustCompile(`\b(ab|abs|core|plank|crunch|sit up|oblique|russian twist)\b`), "waist"},
	{regexp.MustCompile(`\b(run|running|jog|bike|cycling|rope|ropes|jump|jacks|burpee|sprint|treadmill|stair)\b`), "cardio"},
	{regexp.MustCompile(`\bneck\b`), "neck"},
	{regexp.MustCompile(`\bgrip\b`), "lower arms"},
}

var sepToSpaceRE = regexp.MustCompile(`[-_/]+`)

// bpFromName is import-csv.js bpFromName: the body part a name gives away,
// or "" when it gives none away. Hyphens, underscores and slashes read as
// spaces first: "Stiff-Legged Deadlift" and "Chest-Supported Row" are the
// same names the rules above spell with a space.
func bpFromName(name string) string {
	n := sepToSpaceRE.ReplaceAllString(strings.ToLower(name), " ")
	n = strings.TrimSpace(collapseSpaceRE.ReplaceAllString(n, " "))
	for _, r := range nameBPRules {
		if r.re.MatchString(n) {
			return r.bp
		}
	}
	return ""
}

/* ---------- resolveExercise + newCustomExercise (log-workout.ts) ---------- */

// exCandidate is log-workout.ts candidateOf: a library hit listed for the
// user to pick — enough of the row to tell neighbours apart. Equipment and
// body part are null, never absent, as the app's own candidate is.
type exCandidate struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	Equipment *string `json:"equipment"`
	BodyPart  *string `json:"bodyPart"`
}

func candidateOf(id string) exCandidate {
	ex, ok := catalogueByID[id]
	if !ok {
		return exCandidate{ID: id}
	}
	c := exCandidate{ID: id, Name: ex.Name}
	if ex.Equipment != "" {
		c.Equipment = &ex.Equipment
	}
	if ex.BodyPart != "" {
		c.BodyPart = &ex.BodyPart
	}
	return c
}

// exCandidateMini is a { id, name } candidate — the app's own smaller form
// (an exercise the profile already has, or one held under a rename).
type exCandidateMini struct {
	ID   string  `json:"id"`
	Name *string `json:"name"`
}

// exerciseHit is log-workout.ts ExerciseHit: what a reference named — a
// catalogue id, one of the profile's own exercises, a newly made one — or the
// problem with it and the candidates to choose from.
type exerciseHit struct {
	id         string
	name       string
	custom     bool
	created    bool
	kind       string
	problem    string
	ambiguous  bool
	candidates []any
}

// resolveExercise is log-workout.ts resolveExercise: the exercise a reference
// names — a catalogue id (a drawing alias filed under its canonical id, as
// the importer does), one of the profile's own exercises by id or by name,
// else a catalogue name that means exactly one entry. Anything else is a
// problem with the candidates to choose from.
func resolveExercise(S map[string]any, ref any) exerciseHit {
	text := strings.TrimSpace(str(ref))
	if text == "" {
		return exerciseHit{problem: "no exercise named"}
	}
	var customs []map[string]any
	for _, item := range listOf(objOf(S)["customEx"]) {
		if c := objOf(item); c != nil && str(c["id"]) != "" {
			customs = append(customs, c)
		}
	}
	for _, c := range customs {
		if str(c["id"]) == text {
			return exerciseHit{id: str(c["id"]), name: str(c["n"]), custom: true}
		}
	}
	canon := canonicalExId(text)
	if _, ok := catalogueByID[text]; ok {
		if _, ok := catalogueByID[canon]; ok {
			return exerciseHit{id: canon, name: catalogueByID[canon].Name}
		}
	}
	// Compared as stored: an exercise made from a longer name keeps its first
	// CUSTOM_NAME_MAX characters, and the same long name has to find it again
	// instead of making it twice.
	cut := sliceUTF16(text, customNameMax)
	var named []map[string]any
	for _, c := range customs {
		if nameKey(c["n"]) == nameKey(cut) {
			named = append(named, c)
		}
	}
	if len(named) == 1 {
		return exerciseHit{id: str(named[0]["id"]), name: str(named[0]["n"]), custom: true}
	}
	if len(named) > 1 {
		cands := []any{}
		for _, c := range named {
			n := str(c["n"])
			cands = append(cands, exCandidateMini{ID: str(c["id"]), Name: &n})
		}
		return exerciseHit{
			problem:    "several of your own exercises have this name; pass one id",
			ambiguous:  true,
			candidates: cands,
		}
	}
	co := exerciseCandidates(text, 5)
	if co.id != "" {
		if ex, ok := catalogueByID[co.id]; ok {
			return exerciseHit{id: co.id, name: ex.Name, kind: co.kind}
		}
	}
	problem := "no exercise in the library matches"
	if co.kind == "none" || len(co.candidates) == 0 {
		if len(co.candidates) > 0 {
			problem += "; these only share a word with it"
		}
	} else {
		problem = "more than one exercise matches; pass one id"
	}
	var cands []any
	for _, cid := range co.candidates {
		if _, ok := catalogueByID[cid]; ok {
			cands = append(cands, candidateOf(cid))
		}
	}
	// The library's own name for several entries ("pull up"): a question for
	// the user, never a new exercise of that name.
	ambiguous := co.kind == "exact" && len(co.candidates) > 0
	return exerciseHit{problem: problem, candidates: cands, ambiguous: ambiguous}
}

// newCustomExercise is log-workout.ts newCustomExercise: one of the profile's
// own exercises made from a name the library does not have (log_workout's
// and the routine tools' create_custom, and create_exercise), or the problem
// with it. The body part is the one given, else read off the name. The id
// comes from the name, like an import's, so the same name made twice before a
// sync, or by two of the tools, is one exercise.
func newCustomExercise(name any, bodyPart any) (map[string]any, string) {
	n := sliceUTF16(strings.TrimSpace(str(name)), customNameMax)
	bp := bpFromName(n)
	if bodyPart != nil {
		bp = str(bodyPart)
	}
	if !containsString(logBodyParts, bp) {
		return nil, "needed for a new exercise: one of " + strings.Join(logBodyParts, ", ")
	}
	custom := map[string]any{
		"id":     importId("mc", nameKey(n)),
		"n":      n,
		"custom": true,
		"eq":     "custom",
		"tg":     "",
		"desc":   "",
		"bp":     bp,
	}
	return custom, ""
}

// allExercisesOf is exercises.ts allExercises: every exercise the profile
// has — its own first, then the catalogue — with the merged-away ones out of
// the lists.
func allExercisesOf(S map[string]any) []Exercise {
	out := customExercises(S)
	out = append(out, catalogueRows...)
	if away := mergedAwayIds(S); away != nil {
		kept := out[:0:0]
		for _, e := range out {
			if !away[e.ID] {
				kept = append(kept, e)
			}
		}
		return kept
	}
	return out
}

// muscleListOf is log-workout.ts muscles(): the muscle names of an input
// field, each String()'d, no repeats.
func muscleListOf(v any) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, item := range listOf(v) {
		s := str(item)
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

// createCustomExercise is log-workout.ts createCustomExercise: one of the
// profile's own exercises added to S.customEx (mutated), with no session and
// no routine. A name the library or the profile already has, in any case, is
// refused with the id to use, as the app's own form refuses it; so is one the
// other tools would file under an existing exercise. Returns the exercise,
// the close matches to show the user, or the problems (S untouched).
func createCustomExercise(S map[string]any, input map[string]any) (map[string]any, []any, []logProblem) {
	raw := cleanText(input["name"])
	if raw == "" {
		return nil, nil, []logProblem{{Field: "name", Problem: "an exercise needs a name"}}
	}
	if utf16Len(raw) > customNameMax {
		return nil, nil, []logProblem{{Field: "name", Problem: fmt.Sprintf("at most %d characters", customNameMax)}}
	}
	all := allExercisesOf(S)
	for _, e := range all {
		if nameKey(e.Name) == nameKey(raw) {
			n := e.Name
			return nil, nil, []logProblem{{
				Field:      "name",
				Problem:    "this exercise already exists; use its id",
				Candidates: []any{exCandidateMini{ID: e.ID, Name: &n}},
			}}
		}
	}
	// Matched the way log_workout and create_custom match it, so a name they
	// would file under an existing exercise ("skull crusher", "push up") is
	// not made as a new one here.
	hit := resolveExercise(S, raw)
	if hit.ambiguous {
		return nil, nil, []logProblem{{
			Field:      "name",
			Problem:    "this name already means more than one exercise; use one of these ids",
			Candidates: hit.candidates,
		}}
	}
	if hit.id != "" && hit.kind != "near" {
		var cands []any
		if hit.custom {
			n := hit.name
			cands = append(cands, exCandidateMini{ID: hit.id, Name: &n})
		} else {
			cands = append(cands, candidateOf(hit.id))
		}
		problem := fmt.Sprintf("the library already has this as %q; use its id, or a more specific name if it is a different exercise", hit.name)
		if hit.custom {
			problem = "you already have this exercise; use its id"
		}
		return nil, nil, []logProblem{{Field: "name", Problem: problem, Candidates: cands}}
	}
	// Every word of it in a longer library name: made, with those listed for
	// the user to check.
	var closeMatches []any
	if hit.kind == "near" && hit.id != "" {
		closeMatches = append(closeMatches, candidateOf(hit.id))
	}
	custom, madeProblem := newCustomExercise(raw, input["body_part"])
	if madeProblem != "" {
		return nil, nil, []logProblem{{Field: "body_part", Problem: madeProblem}}
	}
	if input["equipment"] != nil && !containsString(allEquipment(), str(input["equipment"])) {
		return nil, nil, []logProblem{{Field: "equipment", Problem: "one of " + strings.Join(allEquipment(), ", ")}}
	}
	prim0 := muscleListOf(input["primary_muscles"])
	sec0 := muscleListOf(input["secondary_muscles"])
	var unknown []string
	for _, m := range append(append([]string{}, prim0...), sec0...) {
		if !containsString(muscles, m) {
			unknown = append(unknown, m)
		}
	}
	if len(unknown) > 0 {
		return nil, nil, []logProblem{{Field: "muscles", Problem: "not muscles the app knows: " + strings.Join(unknown, ", ")}}
	}
	// The id comes from the name it was first made under: one renamed or
	// merged away since still holds it.
	customID := str(custom["id"])
	into := mergedInto(S, customID)
	held := ""
	for _, item := range listOf(S["customEx"]) {
		if c := objOf(item); c != nil && str(c["id"]) == customID {
			held = customID
			break
		}
	}
	if held == "" && into != customID {
		held = into
	}
	if held != "" {
		var heldName *string
		for _, e := range all {
			if e.ID == held {
				n := e.Name
				heldName = &n
				break
			}
		}
		return nil, nil, []logProblem{{
			Field:      "name",
			Problem:    "an exercise first made under this name is still yours, renamed or merged; use its id",
			Candidates: []any{exCandidateMini{ID: held, Name: heldName}},
		}}
	}
	if input["equipment"] != nil {
		custom["eq"] = str(input["equipment"])
	}
	desc := sliceUTF16(strings.TrimSpace(str(input["description"])), descMax)
	if desc != "" {
		custom["desc"] = desc
	}
	// Stored as the app's form stores them (sheets.jsx save). Without any,
	// muscle_balance scores it from its body part, as it does one made in the
	// form with none picked.
	bp := str(custom["bp"])
	if len(prim0) > 0 || len(sec0) > 0 || bp == "cardio" {
		prim := inMuscleOrder(prim0)
		if bp == "cardio" {
			prim = []string{"cardiovascular system"}
		}
		var secFiltered []string
		for _, m := range sec0 {
			if !containsString(prim, m) {
				secFiltered = append(secFiltered, m)
			}
		}
		sm := inMuscleOrder(secFiltered)
		tg := ""
		for _, m := range prim0 {
			if containsString(prim, m) {
				tg = m
				break
			}
		}
		if tg == "" && len(prim) > 0 {
			tg = prim[0]
		}
		custom["tg"] = tg
		custom["sm"] = anySliceOfStrings(sm)
		groups := append(append([]string{}, prim...), sm...)
		custom["muscleGroups"] = anySliceOfStrings(groups)
		custom["primaries"] = anySliceOfStrings(prim)
		custom["secondaries"] = anySliceOfStrings(sm)
		custom["mv"] = muscleModel
	}
	S["customEx"] = append(listOf(S["customEx"]), custom)
	return custom, closeMatches, nil
}

/* ---------- the row builders (log-workout.ts rowOf/cardioRows) ---------- */

// profileUnitConv is log-workout.ts ProfileUnit: what a described weight
// means in the profile's unit.
type profileUnitConv struct {
	unit        string
	profileUnit string
}

func (c profileUnitConv) toKg(w float64) float64 {
	if c.unit == "lb" {
		return w * lbToKg
	}
	return w
}

// convert: converted only when the description is in the other unit, to the
// tenth the importer keeps.
func (c profileUnitConv) convert(w float64) float64 {
	if c.unit == c.profileUnit {
		return w
	}
	if c.unit == "lb" {
		return round1(w * lbToKg)
	}
	return round1(w / lbToKg)
}

// logProblem is log-workout.ts LogProblem: one thing to settle with the user.
// Exercise is present (possibly null) only on the exercise-resolution
// problem; Candidates only when there are any to offer.
type logProblem struct {
	Field      string `json:"field"`
	Problem    string `json:"problem"`
	Exercise   *any   `json:"exercise,omitempty"`
	Candidates []any  `json:"candidates,omitempty"`
}

// rowOf is log-workout.ts rowOf: one described set as the row the app stores,
// or a reason it cannot be one. `mode` is the exercise's: reps and seconds
// are two different exercises' worth of meaning, never one row.
func rowOf(set map[string]any, mode string, conv profileUnitConv) (map[string]any, string) {
	repsV, hasReps := num(set["reps"])
	secsV, hasSecs := num(set["seconds"])
	weightV := 0.0
	if set["weight"] != nil {
		w, ok := num(set["weight"])
		if !ok {
			return nil, "weight must be a number of 0 or more"
		}
		weightV = w
	}
	if weightV < 0 {
		return nil, "weight must be a number of 0 or more"
	}
	kg := conv.toKg(weightV)
	if kg > logMaxKg {
		return nil, fmt.Sprintf("weight over %s kg", numText(logMaxKg))
	}
	row := map[string]any{"done": true}
	if mode == "time" {
		if hasSecs {
			row["sec"] = secsV
		}
		row["w"] = conv.convert(weightV)
	} else {
		if hasReps {
			row["r"] = repsV
		}
		row["w"] = conv.convert(weightV)
	}
	if jsStrictBool(set["warmup"]) {
		row["phase"] = "warmup"
	}
	if jsStrictBool(set["failure"]) {
		if jsStrictBool(set["warmup"]) {
			return nil, "a warm-up set is not taken to failure"
		}
		row["failure"] = true
	}
	if set["rir"] != nil || set["rpe"] != nil {
		if mode == "time" {
			return nil, "effort (RIR/RPE) is logged on rep sets only"
		}
		if set["rir"] != nil && set["rpe"] != nil {
			return nil, "give RIR or RPE, not both"
		}
		kind := "rpe"
		if set["rir"] != nil {
			kind = "rir"
		}
		v, ok := num(set[kind])
		e := effortScales[kind]
		if !ok || v < e.min || v > e.max {
			return nil, fmt.Sprintf("%s must be between %s and %s", e.hd, numText(e.min), numText(e.max))
		}
		row[kind] = v
	}
	return row, ""
}

// fromSpeedVal is speed.js fromSpeed: a speed read in `unit` as km/h. (Upstream's
// fromSpeed has no other caller in this slice; speed.go skipped it.)
func fromSpeedVal(v float64, unit string) float64 {
	if unit == "mph" {
		return jsRound(v*kmhPerMph*100) / 100
	}
	return v
}

// cardioRows is log-workout.ts cardioRows: a cardio exercise's described sets
// as the rows the app stores — { min, speed (km/h), km?, incline?, rpe?,
// done }, as a cardio set finished on the phone. Minutes are whole, as the
// app's stepper is; a distance stands in for the speed (and is kept,
// lib/distance.js); no weight, reps or RIR. Problems accumulate into
// `problems`; the rows are nil when any was added.
func cardioRows(sets []map[string]any, at string, ex Exercise, speedUnit string, problems *[]logProblem) []map[string]any {
	rows := []map[string]any{}
	before := len(*problems)
	distUnit := "km"
	if speedUnit == "mph" {
		distUnit = "mi"
	}
	for j, s := range sets {
		where := fmt.Sprintf("%s.sets[%d]", at, j)
		skip := false
		for _, k := range []string{"reps", "seconds", "weight", "rir"} {
			if s[k] != nil {
				*problems = append(*problems, logProblem{Field: where, Problem: fmt.Sprintf("a cardio set is minutes (and speed or distance), not %s", k)})
				skip = true
				break
			}
		}
		if skip {
			continue
		}
		if jsStrictBool(s["warmup"]) || jsStrictBool(s["failure"]) {
			*problems = append(*problems, logProblem{Field: where, Problem: "a cardio set is not a warm-up or taken to failure"})
			continue
		}
		minV, ok := num(s["minutes"])
		if !ok || minV != math.Trunc(minV) || minV < 1 || minV > logMaxCardioMin {
			*problems = append(*problems, logProblem{Field: where + ".minutes", Problem: fmt.Sprintf("whole minutes, 1–%s", numText(logMaxCardioMin))})
			continue
		}
		if s["speed"] != nil && s["distance"] != nil {
			*problems = append(*problems, logProblem{Field: where, Problem: "give the speed or the distance, not both"})
			continue
		}
		row := map[string]any{"min": minV, "speed": 0.0, "done": true}
		if s["speed"] != nil {
			v, ok := num(s["speed"])
			if !ok || v < 0 {
				*problems = append(*problems, logProblem{Field: where + ".speed", Problem: "must be 0 or more"})
				continue
			}
			row["speed"] = fromSpeedVal(v, speedUnit)
		} else if s["distance"] != nil {
			d, ok := num(s["distance"])
			if !ok || d <= 0 {
				*problems = append(*problems, logProblem{Field: where + ".distance", Problem: "must be more than 0"})
				continue
			}
			km := d
			if distUnit == "mi" {
				km = d * kmhPerMph
			}
			row["km"] = jsRound(km*10000) / 10000
			row["speed"] = jsRound(km/(minV/60)*100) / 100
		}
		if num0(row["speed"]) > logMaxKmh {
			*problems = append(*problems, logProblem{Field: where, Problem: fmt.Sprintf("over %s km/h: check the unit (speed_unit) or the minutes", numText(logMaxKmh))})
			continue
		}
		if s["incline"] != nil {
			if !inclineFits(ex) {
				*problems = append(*problems, logProblem{Field: where + ".incline", Problem: "this exercise has no incline (a bike or a rower)"})
				continue
			}
			g, fits := clampIncline(s["incline"])
			inV, inOK := num(s["incline"])
			// A non-number reads as 0 for the range checks: inside the range,
			// and clampIncline already said no to it.
			if !fits || !inOK || inV < 0 || inV > logMaxIncline {
				*problems = append(*problems, logProblem{Field: where + ".incline", Problem: fmt.Sprintf("percent, 0–%s", numText(logMaxIncline))})
				continue
			}
			if g > 0 {
				row["incline"] = g
			}
		}
		if s["rpe"] != nil {
			v, ok := num(s["rpe"])
			e := effortScales["rpe"]
			if !ok || v < e.min || v > e.max {
				*problems = append(*problems, logProblem{Field: where + ".rpe", Problem: fmt.Sprintf("RPE must be between %s and %s", numText(e.min), numText(e.max))})
				continue
			}
			row["rpe"] = v
		}
		rows = append(rows, row)
	}
	if len(*problems) > before {
		return nil
	}
	return rows
}

/* ---------- buildLoggedWorkout ---------- */

// resolvedExercise is log-workout.ts ResolvedExercise: what an exercise
// reference resolved to, for the reply's you_said / new_custom_exercise /
// weight_means.
type resolvedExercise struct {
	input       any
	id          string
	name        string
	mode        string
	weightMeans string
	created     bool
}

// builtWorkout is log-workout.ts BuiltWorkout: the built session and everything
// the caller needs to file it and read it back.
type builtWorkout struct {
	workout  map[string]any
	past     bool
	customEx []map[string]any
	resolved []resolvedExercise
}

// rawVal is the input's own value for a key, nil when it is not there (JS's
// `?? null` on a missing field).
func rawVal(m map[string]any, k string) any {
	if m == nil {
		return nil
	}
	return m[k]
}

// workoutFingerprint is the id seed: JSON.stringify of the description as the
// caller sent it — only what the caller sent, never the start filled in from
// `now` or a converted weight. The same call made again — its answer lost to
// a timeout, a client retrying — names the same workout.
func workoutFingerprint(input map[string]any, exercises []any) string {
	fpEx := []any{}
	for _, item := range exercises {
		ex := objOf(item)
		if ex == nil {
			ex = map[string]any{}
		}
		setsArr := []any{}
		for _, sItem := range listOf(ex["sets"]) {
			s := objOf(sItem)
			if s == nil {
				s = map[string]any{}
			}
			row := []any{rawVal(s, "reps"), rawVal(s, "seconds"), rawVal(s, "weight"), jsStrictBool(s["warmup"]), jsStrictBool(s["failure"]), rawVal(s, "rir"), rawVal(s, "rpe")}
			// Cardio's fields join only when there are any: every lifting
			// description keeps the id it always had, so a retry across
			// versions still finds its workout.
			cardio := []any{rawVal(s, "minutes"), rawVal(s, "speed"), rawVal(s, "distance"), rawVal(s, "incline")}
			anyCardio := false
			for _, v := range cardio {
				if v != nil {
					anyCardio = true
					break
				}
			}
			if anyCardio {
				row = append(row, cardio...)
				row = append(row, rawVal(input, "speedUnit"))
			}
			setsArr = append(setsArr, row)
		}
		fpEx = append(fpEx, []any{rawVal(ex, "exercise"), jsStrictBool(ex["createCustom"]), rawVal(ex, "note"), setsArr})
	}
	fp := []any{
		rawVal(input, "date"), rawVal(input, "start"), rawVal(input, "durationMin"),
		rawVal(input, "name"), rawVal(input, "note"), rawVal(input, "unit"), fpEx,
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(fp); err != nil {
		return ""
	}
	return strings.TrimSuffix(buf.String(), "\n")
}

// parseLocal parses a local 'YYYY-MM-DDTHH:MM:SS' the way the app's
// `new Date('...')` does — in the server's zone, the one todayISO and isoOf
// use, so `d` and `start` agree the way they do for a live session.
func parseLocal(text string) (int64, bool) {
	t, err := time.ParseInLocation("2006-01-02T15:04:05", text, time.Local)
	if err != nil {
		return 0, false
	}
	return t.UnixMilli(), true
}

// backfillStart is backfill.js backfillStart: the hour a session logged into
// the past without a start of its own begins — 18:00 local, as when a session
// is logged in the app.
func backfillStart(iso string) int64 {
	ms, ok := parseLocal(iso + "T18:00:00")
	if !ok {
		return 0
	}
	return ms
}

// insertChronological is backfill.js insertChronological: the workouts array
// is chronological (History reverses it), so a past workout cannot just be
// pushed — it goes where its date and start time put it, after anything from
// the same moment.
func insertChronological(workouts []any, w map[string]any) []any {
	wd := str(w["d"])
	ws := num0(w["start"])
	i := len(workouts)
	for i > 0 {
		prev := objOf(workouts[i-1])
		pd, ps := "", 0.0
		if prev != nil {
			pd = str(prev["d"])
			ps = num0(prev["start"])
		}
		if pd < wd || (pd == wd && ps <= ws) {
			break
		}
		i--
	}
	out := make([]any, 0, len(workouts)+1)
	out = append(out, workouts[:i]...)
	out = append(out, w)
	out = append(out, workouts[i:]...)
	return out
}

// sameMap compares two document maps by reference — the app's `w === moved`,
// which no deep equality gives: the very workout being filed keeps its own
// badges, and only its own.
func sameMap(a, b map[string]any) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return reflect.ValueOf(a).Pointer() == reflect.ValueOf(b).Pointer()
}

// rebuildPrHistory is workout-date.ts rebuildPrHistory: the history after a
// backfilled session is filed. Only `ids` are reconsidered — every other
// badge in history is left exactly as it was. A badge it leads with and one
// it falsifies on a later session taken away are both corrections; handing
// out new ones to a session that cannot gain one still raises the bar for
// the next. `moved` (the workout being filed, or nil) keeps its own.
func rebuildPrHistory(workouts []any, ids map[string]bool, moved map[string]any) []any {
	if len(ids) == 0 {
		return workouts
	}
	best := map[string]float64{}
	out := make([]any, 0, len(workouts))
	for _, item := range workouts {
		w := objOf(item)
		if w == nil {
			out = append(out, item)
			continue
		}
		had := strList(w["prs"])
		var kept []string
		trains := false
		for _, eItem := range listOf(w["entries"]) {
			e := objOf(eItem)
			if e == nil {
				continue
			}
			eid := str(e["id"])
			if !ids[eid] {
				continue
			}
			trains = true
			top := bestWeightForEntry(e)
			// Leads everything dated before it. "Leads" is the finish sheet's
			// own test (beatsWeight): on an assistance machine the record is
			// the least help, so there a lighter load leads (issue #232).
			leads := beatsWeightOf(e["id"], top, best[eid])
			if leads {
				best[eid] = top
			}
			if leads && (sameMap(w, moved) || containsString(had, eid)) {
				kept = append(kept, eid)
			}
		}
		if !trains {
			out = append(out, w)
			continue
		}
		seen := map[string]bool{}
		prs := []string{}
		for _, id := range had {
			if !ids[id] && !seen[id] {
				seen[id] = true
				prs = append(prs, id)
			}
		}
		for _, id := range kept {
			if !seen[id] {
				seen[id] = true
				prs = append(prs, id)
			}
		}
		if len(prs) == len(had) {
			same := true
			for i := range prs {
				if prs[i] != had[i] {
					same = false
					break
				}
			}
			if same {
				out = append(out, w)
				continue
			}
		}
		nw := copyMap(w)
		nw["prs"] = anySliceOfStrings(prs)
		out = append(out, nw)
	}
	return out
}

// buildLoggedWorkout is log-workout.ts buildLoggedWorkout: build the workout
// a description stands for, against profile `S`, without touching it.
//
// `input` (the normalized tool arguments): { date, start?, durationMin?,
// name?, note?, unit?, speedUnit?, exercises: [{ exercise, createCustom?,
// bodyPart?, note?, sets: [...] }] }.
//
// `now` is the clock of the call; `fallbackUnit` and `meanings` are what the
// caller fixes once per request, from the profile as it first read it:
// another device switching kg ↔ lb, or a dumbbell default from each to total,
// between two attempts must not change what the same 20 is.
//
// Every problem in the whole description comes back at once, so one round
// trip to the user settles them all.
func buildLoggedWorkout(S map[string]any, input map[string]any, now int64, fallbackUnit string, meanings map[string]any) (builtWorkout, []logProblem) {
	problems := []logProblem{}
	today := localIso(time.UnixMilli(now))
	date, isDateStr := input["date"].(string)
	if !isDateStr || !validISODate(date) {
		problems = append(problems, logProblem{Field: "date", Problem: "must be a real YYYY-MM-DD date"})
	} else if date > today {
		problems = append(problems, logProblem{Field: "date", Problem: "is in the future"})
	}
	if input["start"] != nil && !hhmmRE.MatchString(str(input["start"])) {
		problems = append(problems, logProblem{Field: "start", Problem: "must be HH:MM (24 h)"})
	}
	durRaw := input["durationMin"]
	var durV float64
	hasDur := false
	if durRaw != nil {
		v, ok := num(durRaw)
		hasDur = true
		durV = v
		if !ok || v <= 0 || v > logMaxDurationMin {
			problems = append(problems, logProblem{Field: "durationMin", Problem: fmt.Sprintf("must be 1–%s minutes", numText(logMaxDurationMin))})
		}
	}
	profileUnit := "kg"
	if str(S["unit"]) == "lb" {
		profileUnit = "lb"
	}
	var unitVal any
	if input["unit"] == nil {
		if fallbackUnit == "lb" || fallbackUnit == "kg" {
			unitVal = fallbackUnit
		} else {
			unitVal = profileUnit
		}
	} else {
		unitVal = input["unit"]
	}
	unit := str(unitVal)
	if unit != "kg" && unit != "lb" {
		problems = append(problems, logProblem{Field: "unit", Problem: "must be 'kg' or 'lb'"})
	}
	// Cardio speeds and distances: in the unit given, else the profile's speed
	// unit; stored in km/h and km.
	var speedUnitVal any
	if input["speedUnit"] == nil {
		speedUnitVal = speedUnitOf(S)
	} else {
		speedUnitVal = input["speedUnit"]
	}
	speedUnit := str(speedUnitVal)
	if speedUnit != "kmh" && speedUnit != "mph" {
		problems = append(problems, logProblem{Field: "speedUnit", Problem: "must be 'kmh' or 'mph'"})
	}
	conv := profileUnitConv{unit: unit, profileUnit: profileUnit}

	exerciseInputs := listOf(input["exercises"])
	if exerciseInputs == nil {
		exerciseInputs = []any{}
	}
	if len(exerciseInputs) == 0 {
		problems = append(problems, logProblem{Field: "exercises", Problem: "at least one exercise"})
	}
	if len(exerciseInputs) > logMaxExercises {
		problems = append(problems, logProblem{Field: "exercises", Problem: fmt.Sprintf("at most %d", logMaxExercises)})
	}

	var customEx []map[string]any
	var resolved []resolvedExercise
	entries := []map[string]any{}
	limit := min(len(exerciseInputs), logMaxExercises)
	for i := 0; i < limit; i++ {
		ex := objOf(exerciseInputs[i])
		if ex == nil {
			ex = map[string]any{}
		}
		at := fmt.Sprintf("exercises[%d]", i)
		// The profile with the exercises made so far in this very description:
		// a name the second exercise gives must find the first one's.
		s2 := copyMap(S)
		merged := append(listOf(S["customEx"]), anySliceOfMaps(customEx)...)
		s2["customEx"] = merged
		hit := resolveExercise(s2, ex["exercise"])
		// A name that means several exercises is a question, never a new one.
		if hit.problem != "" && !hit.ambiguous && jsStrictBool(ex["createCustom"]) && strings.TrimSpace(str(ex["exercise"])) != "" {
			made, madeProblem := newCustomExercise(ex["exercise"], ex["bodyPart"])
			if madeProblem != "" {
				problems = append(problems, logProblem{Field: at + ".bodyPart", Problem: madeProblem})
				continue
			}
			customEx = append(customEx, made)
			hit = exerciseHit{id: str(made["id"]), name: str(made["n"]), custom: true, created: true}
		}
		if hit.problem != "" {
			exRaw := ex["exercise"]
			problems = append(problems, logProblem{Field: at + ".exercise", Exercise: &exRaw, Problem: hit.problem, Candidates: hit.candidates})
			continue
		}
		sets := listOf(ex["sets"])
		if sets == nil {
			sets = []any{}
		}
		if len(sets) == 0 || len(sets) > logMaxSets {
			problems = append(problems, logProblem{Field: at + ".sets", Problem: fmt.Sprintf("1–%d sets", logMaxSets)})
			continue
		}
		setMaps := []map[string]any{}
		for _, item := range sets {
			if s := objOf(item); s != nil {
				setMaps = append(setMaps, s)
			} else {
				setMaps = append(setMaps, map[string]any{})
			}
		}
		var own *map[string]any
		for _, item := range merged {
			if c := objOf(item); c != nil && str(c["id"]) == hit.id {
				own = &c
				break
			}
		}
		if isCardioOf(hit.id) || (own != nil && str((*own)["bp"]) == "cardio") {
			exForFits := catalogueByID[hit.id]
			if own != nil {
				if ex, ok := exerciseFromDoc(*own); ok {
					exForFits = ex
				}
			}
			rows := cardioRows(setMaps, at, exForFits, speedUnit, &problems)
			if rows == nil {
				continue
			}
			note := sliceUTF16(strings.TrimSpace(str(ex["note"])), entryNoteMax)
			entry := map[string]any{"id": hit.id, "sets": anySliceOfMaps(rows), "target": map[string]any{"id": hit.id, "mode": "cardio"}}
			if note != "" {
				entry["note"] = note
			}
			entries = append(entries, entry)
			resolved = append(resolved, resolvedExercise{input: ex["exercise"], id: hit.id, name: hit.name, mode: "cardio", created: hit.created})
			continue
		}
		cardioField := false
		for _, s := range setMaps {
			if s["minutes"] != nil || s["speed"] != nil || s["distance"] != nil || s["incline"] != nil {
				cardioField = true
				break
			}
		}
		if cardioField {
			problems = append(problems, logProblem{Field: at + ".sets", Problem: "minutes, speed, distance and incline are for cardio exercises; this one takes reps or seconds"})
			continue
		}
		timed, counted := false, false
		for _, s := range setMaps {
			if s["seconds"] != nil {
				timed = true
			}
			if s["reps"] != nil {
				counted = true
			}
		}
		if timed && counted {
			problems = append(problems, logProblem{Field: at + ".sets", Problem: "every set is reps or every set is seconds, not a mix"})
			continue
		}
		mode := "reps"
		if timed {
			mode = "time"
		}
		rows := []map[string]any{}
		for j, s := range setMaps {
			where := fmt.Sprintf("%s.sets[%d]", at, j)
			var v float64
			var ok bool
			if mode == "time" {
				v, ok = num(s["seconds"])
			} else {
				v, ok = num(s["reps"])
			}
			okMode := false
			if mode == "time" {
				okMode = ok && v >= 1 && v <= logMaxSec
			} else {
				okMode = ok && v == math.Trunc(v) && v >= 1 && v <= logMaxReps
			}
			if !okMode {
				if mode == "time" {
					problems = append(problems, logProblem{Field: where, Problem: fmt.Sprintf("seconds must be 1–%s", numText(logMaxSec))})
				} else {
					problems = append(problems, logProblem{Field: where, Problem: fmt.Sprintf("reps must be a whole number 1–%s", numText(logMaxReps))})
				}
				continue
			}
			row, rowProblem := rowOf(s, mode, conv)
			if rowProblem != "" {
				problems = append(problems, logProblem{Field: where, Problem: rowProblem})
				continue
			}
			if mode == "time" {
				row["sec"] = jsRound(v)
			}
			rows = append(rows, row)
		}
		// The meaning of a dumbbell weight is stamped the way a freestyle entry
		// gets it (sheets.jsx swapActiveWorkoutExercise): the exercise's own
		// default, so "20 each" stays 20 each.
		cfg := map[string]any{"id": hit.id}
		if mode == "time" {
			cfg["mode"] = "time"
		}
		var fixed any
		hasFixed := false
		if meanings != nil {
			fixed, hasFixed = meanings[hit.id]
		}
		var target map[string]any
		switch fs, _ := fixed.(string); {
		case hasFixed && (fs == "each" || fs == "total"):
			target = copyMap(cfg)
			target["dbLoad"] = fs
		case hasFixed && fs == "as":
			target = cfg
		default:
			target = withMeaning(S, cfg, hit.id)
		}
		note := sliceUTF16(strings.TrimSpace(str(ex["note"])), entryNoteMax)
		entry := map[string]any{"id": hit.id, "sets": anySliceOfMaps(rows), "target": target}
		if note != "" {
			entry["note"] = note
		}
		entries = append(entries, entry)
		re := resolvedExercise{input: ex["exercise"], id: hit.id, name: hit.name, mode: mode, created: hit.created}
		if dm, ok := target["dbLoad"]; ok {
			re.weightMeans = str(dm)
		}
		resolved = append(resolved, re)
	}
	if len(problems) > 0 {
		return builtWorkout{}, problems
	}

	past := date < today
	// The minutes of cardio and holds are logged facts: a length nobody gave
	// covers them, and a length or start someone gave has to hold them.
	timedMin := 0.0
	for _, e := range entries {
		for _, sItem := range listOf(e["sets"]) {
			s := objOf(sItem)
			if s == nil {
				continue
			}
			timedMin += num0(s["min"]) + num0(s["sec"])/60
		}
	}
	if hasDur && durV < timedMin {
		problems = append(problems, logProblem{Field: "durationMin", Problem: fmt.Sprintf("the timed work alone is %s minutes, longer than the session", numText(math.Ceil(timedMin)))})
		return builtWorkout{}, problems
	}
	fallMin := math.Max(60, math.Ceil(timedMin))
	durOr := func() float64 {
		if hasDur {
			return durV
		}
		return fallMin
	}
	// A length nobody gave is the backfill's hour, as when a session is logged
	// in the app. Into the past without a start: the backfill's 18:00. Today
	// without one it is "just did": it ended now. A length the caller gave is
	// kept as given; the hour that stands in for a missing one is only as long
	// as fits after today's last session (and after midnight), so a "just did"
	// lands after the session just logged in the app rather than overlapping it.
	var startMS, endMS int64
	if input["start"] != nil {
		st, ok := parseLocal(date + "T" + str(input["start"]) + ":00")
		if !ok {
			st = 0
		}
		startMS = st
		endMS = st + int64(durOr()*60000)
		if !hasDur && !past {
			endMS = max(startMS, min(endMS, now))
		}
	} else if past {
		startMS = backfillStart(date)
		endMS = startMS + int64(durOr()*60000)
	} else {
		endMS = now
		midnight, _ := parseLocal(date + "T00:00:00")
		if hasDur {
			startMS = endMS - int64(durV*60000)
			if startMS < midnight {
				problems = append(problems, logProblem{Field: "durationMin", Problem: "a session that long ending now began yesterday: give the date and start it began on"})
				return builtWorkout{}, problems
			}
		} else {
			lastEnd := 0.0
			for _, item := range listOf(S["workouts"]) {
				w := objOf(item)
				if w == nil || str(w["d"]) != date {
					continue
				}
				e := num0(w["end"])
				if e == 0 {
					e = num0(w["start"])
				}
				if e > lastEnd {
					lastEnd = e
				}
			}
			startMS = max(
				endMS-int64(fallMin*60000),
				int64(math.Min(lastEnd, float64(endMS)-math.Ceil(timedMin)*60000)),
				midnight,
			)
			// Too little room after it — a session on file that ended moments
			// ago, or ends after now (another device's clock ahead) — would make
			// a session of seconds, read back as "0 min": the floor instead,
			// overlapping the last minutes of the one before as the app's
			// backfill allows, and still starting after it began, so it is filed
			// after it as a live finish.
			if endMS-startMS < minRoomMS {
				startMS = max(endMS-minRoomMS, midnight)
			}
		}
	}
	if startMS > now {
		problems = append(problems, logProblem{Field: "start", Problem: "is later than now"})
		return builtWorkout{}, problems
	}
	// As the app's own backfill refuses one (sheets.jsx endsInFuture): a
	// finished session that has not finished yet would count its whole length
	// into the stats now.
	if endMS > now {
		problems = append(problems, logProblem{Field: "durationMin", Problem: "the session would end later than now"})
		return builtWorkout{}, problems
	}

	name := sliceUTF16(strings.TrimSpace(str(input["name"])), workoutNameMax)
	if name == "" {
		name = "Workout"
	}
	note := sliceUTF16(strings.TrimSpace(str(input["note"])), workoutNoteMax)
	// The id is the description's, not the clock's (workoutFingerprint).
	id := importId("mw", workoutFingerprint(input, exerciseInputs))

	// A custom exercise's muscles go with the entry, as Finish writes them: a
	// device that deletes the exercise without ever having seen this workout
	// would otherwise leave its sets crediting no muscle at all.
	customs := append(listOf(S["customEx"]), anySliceOfMaps(customEx)...)
	completed := []map[string]any{}
	for _, e := range entries {
		sets := listOf(e["sets"])
		anyWork := false
		for _, sItem := range sets {
			if hasCompletedWork(sItem) {
				anyWork = true
				break
			}
		}
		if !anyWork {
			continue
		}
		comp := map[string]any{
			"id":     e["id"],
			"sets":   sets,
			"topW":   nil,
			"target": e["target"],
		}
		if top := bestWeightForEntry(e); top > 0 {
			comp["topW"] = top
		}
		for _, item := range customs {
			c := objOf(item)
			if c != nil && str(c["id"]) == str(e["id"]) {
				if snap := exerciseMuscleSnapshot(c); snap != nil && len(snap) > 0 {
					comp["muscleSnapshot"] = snap
				}
				break
			}
		}
		if en := strings.TrimSpace(str(e["note"])); en != "" {
			comp["note"] = en
		}
		completed = append(completed, comp)
	}
	// An exercise left without a single set drops out above, and its partner
	// is then a superset of one (cleanupSg, routinewrite.go).
	cleanupSg(completed)

	workout := map[string]any{
		"id":         id,
		"d":          date,
		"start":      float64(startMS),
		"end":        float64(max(startMS, endMS)),
		"routineIds": []any{},
		"routineId":  nil,
		"name":       name,
		"bw":         nil,
		"entries":    anySliceOfMaps(completed),
		"prs":        []any{},
	}
	if note != "" {
		workout["note"] = note
	}
	// Volume as Finish stores it (warm-ups out, "each" counted per bell).
	workout["vol"] = workoutVolume(workout)
	return builtWorkout{workout: workout, past: past, customEx: customEx, resolved: resolved}, nil
}

/* ---------- findDuplicate + appendLoggedWorkout ---------- */

// entriesKey is sameEntries's side: [[id, sets], …] of one workout's entries,
// as JSON — the app's JSON.stringify comparison of the two sides.
func entriesKey(entries any) string {
	type pair struct {
		ID   string `json:"id"`
		Sets any    `json:"sets"`
	}
	out := []pair{}
	for _, item := range listOf(entries) {
		e := objOf(item)
		p := pair{}
		if e != nil {
			p.ID = str(e["id"])
			p.Sets = e["sets"]
		}
		out = append(out, p)
	}
	raw, err := marshalDoc(out)
	if err != nil {
		return ""
	}
	return string(raw)
}

// sameEntries is log-workout.ts sameEntries: two workouts' entries are the
// same when their ids and sets are.
func sameEntries(a, b any) bool { return entriesKey(a) == entriesKey(b) }

// findDuplicate is log-workout.ts findDuplicate: the workout already in `S`
// this one repeats — the same request (its id) first, else the same day with
// the same sets. `sameRequest` tells the two apart: a repeated request is
// never filed again, the same sets are when the caller says it was a second
// session.
func findDuplicate(S map[string]any, workout map[string]any) (map[string]any, bool, bool) {
	var list []map[string]any
	for _, item := range listOf(S["workouts"]) {
		if w := objOf(item); w != nil {
			list = append(list, w)
		}
	}
	wid := str(workout["id"])
	for _, w := range list {
		if str(w["id"]) == wid {
			return w, true, true
		}
	}
	wd := str(workout["d"])
	for _, w := range list {
		if str(w["d"]) == wd && sameEntries(w["entries"], workout["entries"]) {
			return w, false, true
		}
	}
	return nil, false, false
}

// appendLoggedWorkout is log-workout.ts appendLoggedWorkout: file a built
// workout into `S` (mutated) — its new custom exercises, the workout in day
// order, and — as Finish does — its PR badges and confirmed weights for a
// session logged today, or for one logged into the past its badges against
// the history around it and no confirmed weight moved. `allowDuplicate` files
// a session identical to one already there (two real 3×10s on one day).
// Returns added, the duplicate reason, and the filed workout.
func appendLoggedWorkout(S map[string]any, built builtWorkout, now int64, allowDuplicate bool) (bool, string, map[string]any) {
	dupW, sameReq, found := findDuplicate(S, built.workout)
	// A second session with the same sets has its own id already (its start or
	// name differs, and both are in the id), so a retry of it is caught by that
	// id like any other.
	if found && (sameReq || !allowDuplicate) {
		return false, "duplicate", dupW
	}
	w, _ := cloneDoc(built.workout).(map[string]any)
	if w == nil {
		w = map[string]any{}
	}
	customs := listOf(S["customEx"])
	if customs == nil {
		customs = []any{}
	}
	known := map[string]bool{}
	for _, item := range customs {
		if c := objOf(item); c != nil {
			known[str(c["id"])] = true
		}
	}
	for _, c := range built.customEx {
		cid := str(c["id"])
		if known[cid] {
			continue
		}
		used := false
		for _, eItem := range listOf(w["entries"]) {
			if e := objOf(eItem); e != nil && str(e["id"]) == cid {
				used = true
				break
			}
		}
		if used {
			nc := copyMap(c)
			customs = append(customs, nc)
			known[cid] = true
		}
	}
	S["customEx"] = customs
	workouts := listOf(S["workouts"])
	if workouts == nil {
		workouts = []any{}
	}
	// Filed before a session already logged — an earlier day, or this morning
	// when tonight's is already in — it is a backfill: a badge it leads with,
	// and one it falsifies on a later session taken away, which the live-finish
	// rule below would leave standing.
	wd := str(w["d"])
	ws := num0(w["start"])
	later := false
	for _, item := range workouts {
		x := objOf(item)
		if x == nil {
			continue
		}
		if str(x["d"]) > wd || (str(x["d"]) == wd && num0(x["start"]) > ws) {
			later = true
			break
		}
	}
	if built.past || later {
		// stampWorkout (sync-merge.ts): a workout changed after it was logged
		// carries the edit time mergeStates needs to keep the version edited
		// last.
		w["_ts"] = float64(now)
		touched := map[string]bool{}
		for _, eItem := range listOf(w["entries"]) {
			if e := objOf(eItem); e != nil {
				touched[str(e["id"])] = true
			}
		}
		S["workouts"] = rebuildPrHistory(insertChronological(workouts, w), touched, w)
	} else {
		prs := []any{}
		for _, eItem := range listOf(w["entries"]) {
			e := objOf(eItem)
			if e == nil {
				continue
			}
			loads := []float64{}
			for _, sItem := range listOf(e["sets"]) {
				s := objOf(sItem)
				if s == nil || !jsTruth(s["done"]) || isWarmupRow(s) {
					continue
				}
				if wv := num0(s["w"]); wv > 0 {
					loads = append(loads, wv)
				}
			}
			mx := 0.0
			for k, l := range loads {
				if k == 0 {
					mx = l
					continue
				}
				mx = betterWeightOf(e["id"], mx, l)
			}
			as := entryDbLoad(e)
			if beatsWeightOf(e["id"], mx, bestWeightFor(S, str(e["id"]), &as)) {
				prs = append(prs, e["id"])
			}
		}
		w["prs"] = prs
		exW := objOf(S["exWeights"])
		if exW == nil {
			exW = map[string]any{}
			S["exWeights"] = exW
		}
		for _, eItem := range listOf(w["entries"]) {
			e := objOf(eItem)
			if e == nil {
				continue
			}
			eid := str(e["id"])
			mx := bestWeightForEntry(e)
			prev := 0.0
			if m := objOf(exW[eid]); m != nil {
				prev = num0(m["w"])
			}
			if mx > 0 && beatsWeightOf(e["id"], mx, prev) {
				exW[eid] = map[string]any{"w": mx, "d": w["d"]}
			}
		}
		S["workouts"] = insertChronological(workouts, w)
	}
	// What a device's own save stamps: a copy restored without its sync marker
	// compares this, and must not take the server's document for older than its own.
	S["_ts"] = math.Max(float64(now), num0(S["_ts"])+1)
	wid := str(w["id"])
	for _, item := range listOf(S["workouts"]) {
		if x := objOf(item); x != nil && str(x["id"]) == wid {
			return true, "", x
		}
	}
	return true, "", w
}

/* ---------- viewOf (write-tools.js) ---------- */

// viewOfLogged is write-tools.js viewOf: what was (or would be) saved, read
// back the way get_workout reads a session, so the user can check it in the
// words the app uses ("12 × 12 kg", "1:00"). `w` is the shown workout (the
// filed one, or the dry-run preview), `S` the state it was filed against,
// `built` the build that made it (its resolved references and new customs).
func viewOfLogged(w map[string]any, S map[string]any, built builtWorkout, speedUnit string) map[string]any {
	// withCustoms: the profile with the build's new customs in it, as the app
	// has them — entryView reads the exercise's own name and muscles through
	// them.
	wc := copyMap(S)
	wc["customEx"] = append(listOf(S["customEx"]), anySliceOfMaps(built.customEx)...)
	return withCustomsIndexed(wc, func(es *exerciseSet) map[string]any {
		out := map[string]any{}
		out["workout_id"] = w["id"]
		out["date"] = w["d"]
		out["start"] = timeOf(int64(num0(w["start"])))
		if num0(w["end"]) > num0(w["start"]) {
			if s, ok := friendlyDuration(num0(w["end"]) - num0(w["start"])); ok {
				out["duration"] = s
			} else {
				out["duration"] = nil
			}
		} else {
			out["duration"] = nil
		}
		out["name"] = w["name"]
		profUnit := "kg"
		if str(S["unit"]) == "lb" {
			profUnit = "lb"
		}
		out["unit"] = profUnit
		out["volume"] = w["vol"]
		if str(w["note"]) != "" {
			out["note"] = w["note"]
		}
		prs := []any{}
		for _, pid := range strList(w["prs"]) {
			nm := pid
			for _, r := range built.resolved {
				if r.id == pid {
					nm = r.name
					break
				}
			}
			prs = append(prs, nm)
		}
		out["prs"] = prs
		exViews := []any{}
		for _, eItem := range listOf(w["entries"]) {
			e := objOf(eItem)
			if e == nil {
				continue
			}
			v := entryView(es, e, wc, speedUnit)
			var hitRef *resolvedExercise
			for i := range built.resolved {
				if built.resolved[i].id == str(e["id"]) {
					hitRef = &built.resolved[i]
					break
				}
			}
			ev := map[string]any{"id": e["id"], "name": v["name"]}
			if hitRef != nil && hitRef.input != nil && str(hitRef.input) != str(v["name"]) {
				ev["you_said"] = hitRef.input
			}
			if hitRef != nil && hitRef.created {
				ev["new_custom_exercise"] = true
			}
			if hitRef != nil && hitRef.weightMeans != "" {
				wm := "both dumbbells together"
				if hitRef.weightMeans == "each" {
					wm = "per dumbbell"
				}
				ev["weight_means"] = wm
			}
			// The numbers spelled out next to the app's own label ("12×10 F":
			// 12 kg, 10 reps, to failure), so reading it back to the user
			// cannot swap the weight and the reps.
			vSets := listOf(v["sets"])
			eSets := listOf(e["sets"])
			setViews := []any{}
			for i, rowItem := range eSets {
				row := objOf(rowItem)
				label := ""
				if i < len(vSets) {
					if vs := objOf(vSets[i]); vs != nil {
						label = str(vs["label"])
					}
				}
				sv := map[string]any{}
				sv["label"] = label
				if row != nil && row["min"] != nil {
					// A cardio set: its minutes, the speed in the unit the call
					// used (or the profile's), the distance that follows, and
					// the grade.
					sv["minutes"] = row["min"]
					sv["speed"] = jsRound(toSpeed(num0(row["speed"]), speedUnit)*100) / 100
					sv["speed_unit"] = speedUnit
					dist := num0(row["km"])
					if row["km"] == nil {
						dist = num0(row["speed"]) * num0(row["min"]) / 60
					}
					if speedUnit == "mph" {
						sv["distance_mi"] = jsRound(dist/kmhPerMph*100) / 100
					} else {
						sv["distance_km"] = jsRound(dist*100) / 100
					}
					if num0(row["incline"]) != 0 {
						sv["incline"] = row["incline"]
					}
					if row["rpe"] != nil {
						sv["rpe"] = row["rpe"]
					}
				} else {
					sv["weight"] = num0(row["w"])
					if row != nil && row["sec"] != nil {
						sv["seconds"] = row["sec"]
					} else if row != nil {
						sv["reps"] = row["r"]
					}
					if row != nil && str(row["phase"]) == "warmup" {
						sv["warmup"] = true
					}
					if row != nil && jsTruth(row["failure"]) {
						sv["failure"] = true
					}
					if row != nil && row["rir"] != nil {
						sv["rir"] = row["rir"]
					}
					if row != nil && row["rpe"] != nil {
						sv["rpe"] = row["rpe"]
					}
				}
				setViews = append(setViews, sv)
			}
			ev["sets"] = setViews
			if str(e["note"]) != "" {
				ev["note"] = e["note"]
			}
			exViews = append(exViews, ev)
		}
		out["exercises"] = exViews
		return out
	})
}
