import type { Applicability } from "./model.ts";
/** A source-evidence floor. It can add a risk, never remove an AI-reported one. */
export function ruleSafety(sentences: string[], consequences: string[], beforeArrival: boolean, everyone: boolean) {
  const text = sentences.join(" "),
    risk = new Set(consequences.filter((c) => c !== "none"));
  if (/tow(?:ed|ing)?\b/i.test(text)) risk.add("towing");
  if (
    /lock(?:ed)? out|no keys|no (?:self )?check.in|cannot (?:collect|receive|get).*keys|keys.*(?:cannot|not).*after/i.test(
      text,
    )
  )
    risk.add("lockout");
  if (/ends? (?:your|the) stay|terminat\w*.*stay|evict\w*|second.*complaint/i.test(text)) risk.add("losing-stay");
  if (/\$\s*\d|\b(?:fee|fine|charge[ds]?)\b/i.test(text)) risk.add("money");
  if (!consequences.length) risk.add("unknown");
  const arrange =
    beforeArrival ||
    /\b(?:book|reserve|send|request|arrange|provide)\w*[^.!?]*\bbefore\b[^.!?]*(?:arriv|check.in)|\bbefore\b[^.!?]*(?:arriv|check.in)[^.!?]*\b(?:book|reserve|send|request|arrange|provide)/i.test(
      text,
    );
  const second = sentences.filter((s) =>
    /\b(?:second|additional|extra)\b[^.!?]*\b(?:car|vehicle)|\b(?:car|vehicle)[^.!?]*\b(?:second|additional|extra)\b/i.test(
      s,
    ),
  );
  const outside = sentences.filter((s) =>
    /\b(?:early|late)\b[^.!?]*\b(?:arriv|check.in)|\b(?:arriv|check.in)[^.!?]*\b(?:early|late)\b|\bafter\b[^.!?]*\b(?:PM|AM)\b[^.!?]*\b(?:keys|concierge|check.in)\b/i.test(
      s,
    ),
  );
  const applicability: Applicability = everyone
    ? { kind: "always", evidence: sentences }
    : second.length && !outside.length
      ? { kind: "second-car", evidence: second }
      : outside.length && !second.length
        ? { kind: "outside-checkin", evidence: outside }
        : { kind: "unknown", evidence: [] };
  return { consequences: risk.size ? [...risk] : ["none"], beforeArrival: arrange, applicability };
}
