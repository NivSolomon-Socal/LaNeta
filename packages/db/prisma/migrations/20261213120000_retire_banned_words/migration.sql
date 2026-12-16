-- One-time: turn off laneta-server banned words that refuse ordinary comments
-- under whole-word matching (RETIRED_BANNED_WORDS in src/seed/banned-words.ts).
-- Runs once, so an admin can turn a word back on later; the seed never changes them.
UPDATE "BannedWord" SET "isActive" = false WHERE "isActive" = true AND "word" IN ('perro', 'jota', 'indio', 'cono', 'forro', 'chupar', 'retrasado', 'punal', 'puñal', 'te mato', 'gana dinero', 'dick', 'chink');
