# Speediance Android 4.27.00 — initial static inspection

## Evidence and scope

- Input: `Speediance+-+Home+Workout_4.27.00_APKPure.xapk`
- SHA-256: `2982679b1e21c37795e4c189f7292fa024b9991c89c57490a7d14602a508a739`
- XAPK manifest package: `com.speediance.speediance_mobile`
- Version: `4.27.00`, Android `versionCode` / Flutter build number `270`
- Manifest: min SDK 29, target SDK 36
- Package shape: Flutter AOT (`assets/flutter_assets`, `libapp.so` in the `config.armeabi_v7a` split); the XAPK contains a base APK and configuration splits.
- Flutter asset files: 3,773.
- The bundled `pubspec.yaml` identifies Flutter/Dart, SDK constraint `>=3.11.1 <4.0.0`, `dio 5.10.0`, `http 1.6.0`, `hive 2.2.3`, `web_socket_channel 3.0.3`, a custom hosted SSE client, `flutter_blue_plus 1.36.8`, `wifi_iot 0.3.19+3`, `encrypt 5.0.3` and `pointycastle 3.9.1`. This confirms that network/cloud access coexists with BLE/Wi-Fi device features inside the same app.
- Extracted from the compiled AOT binary: 673 unique `/app/...` and `/mobile/...` route-path strings. These are string references, **not yet proof that every route is called in this build**; HTTP method, request schema and server response still need validation.

## Findings with direct support in the package

### 1. Exercise and movement metadata is embedded locally

`assets/actionInfo.json` contains **37 parent categories and 80 child actions**. `assets/GM_actionInfo.json` contains **36 parent categories and 68 child actions**. They include Chinese descriptions of body position, movement path and equipment. They also carry `parent_vlm_whitelist` and `parent_vlm_hint` fields, strongly suggesting that at least part of this metadata supports the app's visual/action-recognition pipeline; the exact runtime usage has not yet been decompiled.

These IDs are **not yet proven to be the cloud `actionLibraryGroup` IDs**. Keep them in a separate source namespace until joined to live catalogue responses using verified mappings.

Flattened source-language records are in `assets/action-descriptions.csv`; the original JSON files are retained unchanged. The two local ID sets share 67 IDs; the generic catalog has 13 IDs not in the GM catalog, while the GM catalog contains ID 0 not present in the generic catalog. These small IDs should be treated as local action-recognition identifiers until a live API join proves otherwise.

### 2. Muscle presentation resources

The package includes SVG body/muscle assets for broad areas including abdomen, arms, back, chest, glutes, hip, legs and shoulders, plus calendar fatigue/recovery illustrations for broad body regions. These are useful for a Recuerdos muscle-map UI. The assets alone do not establish a structured primary/secondary/stabilizer muscle mapping for each exercise.

### 3. EU/account hints

- The AOT binary contains the literal EU API base `https://euapi.speediance.com/api`.
- The embedded English country table lists Spain (`ES`) with `serverType: 10`; France, Germany and the UK also show `serverType: 10`.
- The binary contains `/app/v2/login/verifyIdentity` and `/app/v2/login/byPass`, matching the two-step email/password login flow documented by the independent `speediance-cli` project. This is a strong lead, but a successful login against your account has not been attempted.

### 4. Important route families discovered in the app binary

**Authentication**

- `/app/v2/login/verifyIdentity`
- `/app/v2/login/byPass`
- `/app/v2/login/byCode`, `/bySns`, `/byWechat`, `/resetPass`, `/register`

**Exercise catalogue**

- `/app/actionLibraryTab/list`
- `/app/actionLibraryGroup/trainingPartGroup`
- `/app/actionLibraryGroup/list`, `/search`, `/count`
- `/app/v2/actionLibraryTab/group/list`
- `/app/v2/actionLibraryGroup/page`
- `/mobile/actionLibrary/ropePosition/listByDeviceType`
- `/app/actionPreference/preference`, `/block/groupByTrainingPart`

**Programs and custom templates**

- `/app/v2/customTrainingTemplate`
- `/app/v2/customTrainingTemplate/copy`
- `/app/customTrainingTemplate/getActionLibraryList`
- `/app/customTrainingTemplate/getNextGroupParam`
- `/app/customTrainingTemplate/queryTrainingMethodList`
- `/app/customTrainingTemplate/queryTrainingMethodDetail`
- `/app/customTrainingTemplate/changeTrainingMethod`
- `/app/v2/temporaryTrainingTemplate/saveTemporaryTemplate`
- `/app/v2/temporaryTrainingTemplate/update/`
- `/app/v2/temporaryTrainingTemplate/saveAsPersonalTemplate`
- `/app/v2/temporaryTrainingTemplate/convertAiPreviewToTemplate`
- `/app/v3/customTrainingTemplate/detailByCode`
- `/app/v4/customTrainingTemplate/appPage`

**Scheduling**

- `/app/templateReservation`
- `/app/v5/trainingCalendar/dayNew`, `/monthNew`
- `/app/v6/trainingCalendar/planCalendar`, `/planCalendarDay`

**Workout history and details**

- `/mobile/v2/report/userTrainingDataRecord`
- `/mobile/v2/report/userTrainingRecord`
- `/app/trainingInfo/cttTrainingInfo/` and `...Detail/`
- `/app/trainingInfo/courseTrainingInfo/` and `...Detail/`
- `/app/trainingInfo/freeTraining/` and `...Detail/`
- `/app/trainingInfo/planTrainingInfo/` and `...Detail/`
- `/app/trainingInfo/aiCourseTrainingInfo/` and `...Detail/`
- `/app/trainingInfo/rpe`

**Potentially useful context for an AI coach**

- `/app/userInjuryMuscleLimit/list` and related add/remove/long-term-memory routes
- `/app/userExerciseHabit/getUserExerciseHabit`
- `/app/userBody/current`, `/page`, `/stat`, `/target`
- `/app/userDataStat/trainingPartFatigueInfo`
- `/app/userTestPower/trainingPartList` and `/app/userTestPower/actionLibrary`
- `/app/aiEntry/getAiReply`, `/getHomeAdvice`, `/getRealtimeAdvice`
- `/app/coach/getAiCoachList`

The full route-string inventory is in `docs/api-path-strings.txt`.

### 5. Injury, preference and readiness context

The binary contains route families for user injury/muscle restrictions (`/app/userInjuryMuscleLimit/...`), exercise habits, body measurements/targets, RPE, training-part fatigue and strength assessments. These are potentially valuable inputs for the Recuerdos coach, but we need to validate permissions, payload semantics and whether the user's account exposes them. They should remain optional integration inputs, not assumed facts.

### 6. Workout modes and program semantics

The AOT binary contains UI/resource strings for **Eccentric**, **Isokinetic**, **Constant** and **Spotter**. The independent wrapper also documents mode codes `1=Standard`, `2=Eccentric`, `3=Isokinetic`, `4=Constant`, `5=Spotter`. The uploaded package confirms these mode labels are present in 4.27.00, but the numeric mapping and exact payload behavior still require validation against the 4.27 app/backend, particularly because the APK's Android build number (`270`) is a different value from the version header constant used by some third-party clients.

The binary additionally exposes `trainingMethodId`, `trainingMethodName`, `setsAndReps`, `breakTime`, `breakTime2`, `actionLibraryId` and `selectCompletionMethod` as model/field strings. The relationship between the separate `trainingMethod` subsystem and the resistance modes must be established before we model them as one concept.

## Route inventory counts

The 673 unique path strings comprise **448 `/app/` paths** and **225 `/mobile/` paths**. Pattern-based buckets (overlapping, not additive) include 26 exercise-library-related paths, 35 program/template-related paths, 10 calendar-related paths, 37 workout-history/detail paths, 40 AI coaching/course paths, 77 muscle/health/performance paths, and 22 device/connectivity paths. The complete raw list is retained in `docs/api-path-strings.txt`.

## Architecture recommendation

1. Treat Speediance as an external provider behind a dedicated Gateway/adapter.
2. Keep provider IDs and raw payload snapshots alongside a normalized Recuerdos Training model.
3. Keep the two embedded AI/action-recognition catalogs separate from the cloud exercise catalogue until a verified mapping exists.
4. Model resistance mode, program/training method, set completion type (reps vs timed), unilateral side and rest interval as separate fields until the app contract proves otherwise.
5. Never infer secondary muscles from the app's coarse body SVGs. Enrich anatomy separately with provenance (`provider`, `curated`, `inferred`) and confidence.
6. Store credentials and refreshable tokens only server-side; never expose them to the LLM or browser storage.

## Important distinction: app build number vs API version header

The XAPK/Flutter metadata says `4.27.00+270`; that is the app's package version/build metadata. A third-party wrapper uses a separate `appVersionCode` request-header constant (`40400`). These values must not be conflated. The exact current HTTP `Versioncode` header sent by this 4.27.00 build remains to be verified from an observed request or the corresponding Dart client code path.

## Not yet established

- Successful EU login or real account/device binding.
- Exact HTTP methods, headers and request bodies for every route.
- Full current live exercise catalogue and exercise-to-muscle associations.
- Exact meaning and numeric mapping of every mode in version 4.27.00.
- Whether temporary-template routes are drafts, previews, or all supported save states in the user's account.
- Which routes are active versus retained/dead code.
- Whether the user's exact Gym Monster model supports every discovered field/operation.

## Next validation pass

Use the current application and your own EU account to capture/compare safe request/response pairs for login, catalogue browsing, template creation/editing and calendar scheduling. Start with read-only requests; validate write requests first in dry-run/preview form and then with a clearly named test routine. Document every observed method, path, headers (excluding secrets), schema, response and device scope before implementing the Gateway.
