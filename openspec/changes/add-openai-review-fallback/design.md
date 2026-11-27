## Design

Reuse existing plans and evidence for a missing review. Rate-limit requests across text, images and targeted research through one SQLite scope. Only observed items can use the paid route. After the first valid content review, use OpenAI web search for the remaining unresolved claims, and promote a proposed verdict only when the quoted passage can be read from a tool-returned public source. Preserve claim indices, existing sources and the content-harm assessment.

The reviewed item and unresolved claim set key the fallback cache. For a failed full review, the original queue error and retry remain usable when OpenAI cannot complete it. Foreground reads and score recomposition reuse saved results. One worker revisits recent saved gaps while quota is available, and a scoped maintenance command can select specific saved items. Both publish an append-only revision and preserve the current result until the update commits.

Use GPT-6.1 Terra by default with a conservative shared request budget. Enable production only with the existing relay key and a bounded verification run.
