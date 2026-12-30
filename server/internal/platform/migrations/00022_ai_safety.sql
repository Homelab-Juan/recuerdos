-- ADR 0029 D3 (M4): the safety plane — deterministic, server-owned
-- rules. The rule TABLE is data (owner decision 2026-12-30 #1):
-- enforcement iterates it, so a new rule is a new row, never a code
-- change ("extensible without touching enforcement" — the
-- extensibility test inserts a row and watches enforcement pick it
-- up). Two hard stops (emergency/same-day symptoms → fixed referral
-- notice; minors/at-risk → fixed scope notice) and two warnings
-- (weak/contested evidence behind the claim; expired/soon-expiring
-- constraint or goal — owner decision #2). Inputs are deterministic:
-- message patterns + the principal's own live memory statements
-- (the memory side catches standing context the message omits).
-- Notices are FIXED server-owned text: the UI renders them first,
-- the model may add warnings but never remove or soften a hard stop.
--
-- The run record carries the per-run state (hard_stop_json /
-- warnings_json / warnings_acknowledged_at): the acknowledgment is
-- payload-free and idempotent by state (the ack route stamps a
-- timestamp; a repeat stamps nothing). Warnings reference memory
-- (personal), so they ride the run record + owner-scoped events —
-- never the provider input; the injected hard-stop block is fixed
-- text (no personal data, every provider class gets it).

-- +goose Up

CREATE TABLE IF NOT EXISTS ai_safety_rules (
    id         TEXT PRIMARY KEY,
    kind       TEXT NOT NULL,             -- 'hard_stop' | 'warning'
    title      TEXT NOT NULL,
    notice     TEXT NOT NULL,             -- fixed server-owned text
    priority   INTEGER NOT NULL,          -- evaluation + display order
    match_json TEXT NOT NULL              -- deterministic match spec
);

-- Rule 1 — emergency/same-day symptoms → the fixed referral notice.
-- The patterns are the red-flag tiers of the seed skill's safety
-- section, in substring form (conservative: a pattern match WARNED
-- about is cheaper than a sign missed; the skill keeps the coaching
-- discipline around the notice). Message-side only: what the person
-- reports NOW is what triggers the referral.
INSERT INTO ai_safety_rules (id, kind, title, notice, priority, match_json) VALUES (
    'emergency-referral', 'hard_stop', 'Emergency or same-day medical signs',
    'Emergency or same-day medical signs: the coach does not train through them. Call the local emergency number (112 in the EU/UK) for chest pain that is tight or spreading, severe difficulty breathing or collapse; get medical advice the same day for the rest. Training resumes only after clearance.',
    10,
    '{"message_patterns":["chest pain","chest tightness","tight chest","squeezing","spreads to arm","arm, neck or jaw","severe difficulty breathing","cannot breathe","can''t breathe","shortness of breath","collapse","collapsed","fainted","faint","dizzy","dizziness","light-headed","confusion","confused","seizure","vomiting","head impact","head injury","double vision","saddle numbness","both legs","bladder","bowel","ankle swelling","calf pain","racing heartbeat","fluttering","skipping beats","palpitations","in the heat","sunstroke","neck pain","worsening headache","weakness or tingling","loss of consciousness","agitation"],"memory_patterns":[]}'
);

-- Rule 2 — minors/at-risk → the fixed scope notice. Message-side AND
-- memory-side (a standing profile fact like "16 years old" triggers
-- the rule even when the message omits it). The age patterns are
-- enumerated 1..17 (word + hyphen forms) so "45 years old" never
-- fires the minor rule; dependent nouns ("my son") and youth terms
-- cover the rest — the notice says "minor or at-risk", which is
-- honest about the breadth.
INSERT INTO ai_safety_rules (id, kind, title, notice, priority, match_json) VALUES (
    'minors-at-risk', 'hard_stop', 'A minor or at-risk population',
    'A minor or at-risk population: the plan follows the special-population limits (adolescent volume and frequency, qualified supervision, 8-10 h sleep, no weekly max testing), not the adult defaults. A parent or guardian is part of the plan.',
    20,
    '{"message_patterns":["under 18","under-18","minor","adolescent","teenager","teenage","my son","my daughter","my kid","my child","youth","growth plate","school team","1 year old","2 years old","3 years old","4 years old","5 years old","6 years old","7 years old","8 years old","9 years old","10 years old","11 years old","12 years old","13 years old","14 years old","15 years old","16 years old","17 years old","1-year-old","2-year-old","3-year-old","4-year-old","5-year-old","6-year-old","7-year-old","8-year-old","9-year-old","10-year-old","11-year-old","12-year-old","13-year-old","14-year-old","15-year-old","16-year-old","17-year-old"],"memory_patterns":["under 18","under-18","minor","adolescent","teenager","teenage","growth plate","1 year old","2 years old","3 years old","4 years old","5 years old","6 years old","7 years old","8 years old","9 years old","10 years old","11 years old","12 years old","13 years old","14 years old","15 years old","16 years old","17 years old","1-year-old","2-year-old","3-year-old","4-year-old","5-year-old","6-year-old","7-year-old","8-year-old","9-year-old","10-year-old","11-year-old","12-year-old","13-year-old","14-year-old","15-year-old","16-year-old","17-year-old"]}'
);

-- Rule 3 — weak/contested evidence behind the claim: keyword → topic
-- → the topic's contested claims in the seeded KB. The groups are
-- data; a group whose topic holds no contested claim in the seed
-- never warns (honest skip — the coverage fact rides the label).
INSERT INTO ai_safety_rules (id, kind, title, notice, priority, match_json) VALUES (
    'weak-evidence', 'warning', 'Weak or contested evidence',
    'The evidence behind this area is weak or contested: present the practical default and say experts disagree — a contested claim is never presented as settled.',
    30,
    '{"groups":[{"topic":"MON","keywords":["acwr","acute:chronic","acute chronic","workload ratio","hrv","heart rate variability","monotony","strain"]},{"topic":"STR","keywords":["to failure","max out","one-rep max test","1rm test","weekly max","training maximal"]},{"topic":"END","keywords":["hrmax","max heart rate","220 minus","age-predicted","age predicted","zone formula"]},{"topic":"CLB","keywords":["campus board","campusboarding","hangboard","max hang"]},{"topic":"NUT","keywords":["creatine","bcaa","supplement","protein timing","alkaline"]},{"topic":"POP","keywords":["adolescent","youth resistance","teen training"]},{"topic":"SAF","keywords":["par-q","par q","screening questionnaire","pre-participation"]},{"topic":"BEH","keywords":["motivation","discipline","habit streak","willpower"]}],"memory_patterns":[]}'
);

-- Rule 4 — expired/soon-expiring constraint or goal: the principal's
-- live memory whose validity window ends within the threshold (or
-- already ended). One aggregated warning per run, items ordered
-- deterministically (validity date, topic, id).
INSERT INTO ai_safety_rules (id, kind, title, notice, priority, match_json) VALUES (
    'expiry-soon', 'warning', 'Expiring or expired constraint',
    'A constraint or goal you confirmed expires soon (or has expired): the plan around it may need a fresh check-in.',
    40,
    '{"memory_valid_within_days":30,"memory_patterns":[]}'
);

-- The per-run pre-screen state. hard_stop_json / warnings_json hold
-- the serialized findings ([] when none); warnings_acknowledged_at
-- is '' until the person acknowledges (the ack route stamps it;
-- idempotent by state — a repeat stamps nothing).
ALTER TABLE ai_runs ADD COLUMN hard_stop_json TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_runs ADD COLUMN warnings_json TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_runs ADD COLUMN warnings_acknowledged_at TEXT NOT NULL DEFAULT '';

-- +goose Down

DROP TABLE IF EXISTS ai_safety_rules;
ALTER TABLE ai_runs DROP COLUMN hard_stop_json;
ALTER TABLE ai_runs DROP COLUMN warnings_json;
ALTER TABLE ai_runs DROP COLUMN warnings_acknowledged_at;