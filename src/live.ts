import { Store } from "./store.ts";
import { RuleSource } from "./rule-source.ts";
import { GenerationStore } from "./generation-store.ts";
import { QuizGeneration } from "./generation.ts";
import { sdkClients } from "./ai-clients.ts";
import { attachGenerationJobs } from "./generation-jobs.ts";

export function enableLive(store: Store, origin: string, env: NodeJS.ProcessEnv = process.env) {
  const source = new RuleSource(store.db, origin, { now: store.now });
  store.rulesReader = (id) => source.recent(id);
  store.generation = attachGenerationJobs(
    new QuizGeneration(
      new GenerationStore(store.db, store.now, Boolean(env.VERCEL)),
      source,
      sdkClients(env),
      store.now,
      (id) => store.manager(id, { includeDemo: false }),
    ),
  );
}
