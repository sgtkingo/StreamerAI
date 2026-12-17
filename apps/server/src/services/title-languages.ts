import {
  TitleLanguagesSchema,
  type TitleLanguages,
} from "@streamer-ai/contracts";
import type { Profile } from "@streamer-ai/database";

// Keep title choices out of the public profile and shared catalog records.
export function titleLanguages(profile: Profile | null, titleId?: string) {
  const saved = profile?.preferences.titleLanguages;
  if (
    !titleId ||
    !saved ||
    typeof saved !== "object" ||
    !Object.hasOwn(saved, titleId)
  )
    return undefined;
  return TitleLanguagesSchema.safeParse(
    (saved as Record<string, unknown>)[titleId],
  ).data;
}

export function withTitleLanguages(
  profile: Profile,
  titleId: string,
  value: TitleLanguages,
) {
  const saved = profile.preferences.titleLanguages;
  const choices = new Map(
    Object.entries(saved && typeof saved === "object" ? saved : {}),
  );
  if (value.audio || value.subtitles) choices.set(titleId, value);
  else choices.delete(titleId);
  return {
    ...profile.preferences,
    titleLanguages: Object.fromEntries(choices),
  };
}
