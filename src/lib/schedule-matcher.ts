import type { ScheduleProfile } from "./schedule-schema";

const TITLE_REGEX =
  /\b(ns|ners|s\.?\s*kep|skep|a\.?\s*md\.?\s*kep|amd\.?\s*kep|amdkep|s\.?\s*tr\.?\s*kep|str\.?\s*kep|s\.?\s*km|m\.?\s*kep|dr|hj|h)\b\.?/gi;

export function normalizePersonName(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .toLowerCase()
    .replace(TITLE_REGEX, " ")
    .replace(/[.,\-_/()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeNipDigits(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(/[^0-9]/g, "");
}

export function extractRowNumberDigits(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = raw.trim().match(/\d{1,2}/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isInteger(num) && num >= 1 && num <= 99 ? num : null;
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        (curr[j - 1] ?? 0) + 1,
        (prev[j] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
    }
    for (let j = 0; j <= b.length; j += 1) {
      prev[j] = curr[j] ?? 0;
    }
  }

  return prev[b.length] ?? Math.max(a.length, b.length);
}

function tokenMatchesWithOcrTolerance(targetToken: string, candidateTokens: string[]): boolean {
  for (const cand of candidateTokens) {
    if (cand === targetToken) return true;
    if (targetToken.length >= 5 && cand.length >= 5 && levenshteinDistance(targetToken, cand) <= 1) {
      return true;
    }
  }
  return false;
}

function allTokensContained(
  requiredTokens: string[],
  poolTokens: string[],
  allowOcrTolerance: boolean,
): boolean {
  if (requiredTokens.length === 0 || poolTokens.length === 0) return false;
  return requiredTokens.every((t) =>
    allowOcrTolerance ? tokenMatchesWithOcrTolerance(t, poolTokens) : poolTokens.includes(t),
  );
}

export interface NameMatchResult {
  score: number;
  matched: boolean;
  reason: string;
}

export const NAME_MATCH_THRESHOLD = 0.75;

export function scoreNameMatch(
  candidateName: string | null | undefined,
  profile: ScheduleProfile,
  candidateNip?: string | null,
): NameMatchResult {
  const targetNip = normalizeNipDigits(profile.nip);
  const candNip = normalizeNipDigits(candidateNip);
  if (
    targetNip.length >= 6 &&
    candNip.length >= 6 &&
    (candNip === targetNip || candNip.includes(targetNip) || targetNip.includes(candNip))
  ) {
    return { score: 1.0, matched: true, reason: "nip_exact" };
  }

  const normCand = normalizePersonName(candidateName);
  if (!normCand) {
    return { score: 0, matched: false, reason: "empty_candidate" };
  }
  const candTokens = normCand.split(" ").filter((t) => t.length > 0);

  const normFull = normalizePersonName(profile.fullName);
  const fullTokens = normFull.split(" ").filter((t) => t.length > 0);

  if (normFull && normCand === normFull) {
    return { score: 1.0, matched: true, reason: "full_exact" };
  }

  if (fullTokens.length >= 2) {
    if (
      allTokensContained(fullTokens, candTokens, false) ||
      (candTokens.length >= 2 && allTokensContained(candTokens, fullTokens, false))
    ) {
      return { score: 0.95, matched: true, reason: "full_tokens" };
    }
    if (allTokensContained(fullTokens, candTokens, true)) {
      return { score: 0.85, matched: true, reason: "full_tokens_ocr_tolerance" };
    }
  } else if (fullTokens.length === 1 && fullTokens[0]!.length >= 4) {
    if (tokenMatchesWithOcrTolerance(fullTokens[0]!, candTokens)) {
      return { score: 0.9, matched: true, reason: "single_full_token" };
    }
  }

  for (const rawAlias of profile.aliases) {
    const normAlias = normalizePersonName(rawAlias);
    if (!normAlias) continue;

    if (normCand === normAlias) {
      return { score: 0.92, matched: true, reason: "alias_exact" };
    }

    const aliasTokens = normAlias.split(" ").filter((t) => t.length > 0);
    const significantAliasTokens = aliasTokens.filter((t) => t.length >= 4);

    if (aliasTokens.length >= 2 && allTokensContained(aliasTokens, candTokens, true)) {
      return { score: 0.85, matched: true, reason: "alias_multi_tokens" };
    }

    if (
      aliasTokens.length === 1 &&
      significantAliasTokens.length === 1 &&
      tokenMatchesWithOcrTolerance(significantAliasTokens[0]!, candTokens)
    ) {
      return { score: 0.85, matched: true, reason: "alias_single_token" };
    }
  }

  return { score: 0, matched: false, reason: "no_match" };
}

export function getCoreNameVariations(profile: ScheduleProfile): string[] {
  const variations = new Set<string>();
  const add = (val: string) => {
    const cleaned = val.trim();
    if (cleaned) variations.add(cleaned);
  };

  if (profile.fullName.trim()) {
    add(profile.fullName);
    const core = normalizePersonName(profile.fullName);
    if (core) add(core);
  }
  for (const alias of profile.aliases) {
    add(alias);
    const core = normalizePersonName(alias);
    if (core) add(core);
  }
  return Array.from(variations);
}

export interface RosterEntry {
  rowNumber: string;
  name: string;
  nip: string | null;
}

export function findBestRosterMatch(
  roster: RosterEntry[],
  profile: ScheduleProfile,
): { entry: RosterEntry; match: NameMatchResult } | null {
  let best: { entry: RosterEntry; match: NameMatchResult } | null = null;

  for (const entry of roster) {
    const match = scoreNameMatch(entry.name, profile, entry.nip);
    if (!match.matched || match.score < NAME_MATCH_THRESHOLD) continue;

    const rowBonus =
      profile.rowNumber !== null &&
      profile.rowNumber !== undefined &&
      extractRowNumberDigits(entry.rowNumber) === profile.rowNumber
        ? 0.01
        : 0;

    const totalScore = match.score + rowBonus;
    if (!best || totalScore > best.match.score) {
      best = { entry, match };
    }
  }

  return best;
}
