## MODIFIED Requirements

### Requirement: Assistant retrieval finds and ranks bounded current evidence
The assistant SHALL search using the current question and bounded phrase or term variants, rank candidate snippets by relevance, and select only currently readable non-deleted entries and READY segments from current file versions. Retrieval MUST have fixed hard limits for candidates, queries, snippets and total characters; overview and detailed questions MUST use no more than six evidence excerpts and 4800 excerpt characters. Within those limits, it SHALL choose an evidence budget appropriate to the question: detailed and overview questions SHALL favor complementary passages from distinct relevant sections or entries instead of repeated passages about one point, while specific factual questions SHALL use only the evidence they need. A matching category or tag SHALL make an entry a candidate, but metadata alone MUST NOT be treated as factual evidence. If vector retrieval is unavailable, bounded lexical retrieval SHALL still inspect the text of label-matched candidates and enforce the same authorization and version checks. Weak or absent evidence MUST yield an explicit no-evidence result without a generation call.

#### Scenario: Different wording finds an existing answer
- **WHEN** a visitor asks a Chinese question whose wording differs from a relevant entry title but whose key terms or phrases occur in its body or valid file segments
- **THEN** the assistant selects the relevant current snippet within its evidence limits

#### Scenario: Multiple relevant passages in one entry
- **WHEN** separate current passages in one entry support different parts of a question
- **THEN** the assistant selects both passages when they fit within its hard limits and preserves each passage's source location

#### Scenario: No relevant current evidence
- **WHEN** only unrelated, deleted or stale passages match candidate terms
- **THEN** the assistant returns no evidence and does not call the model

#### Scenario: Detailed overview spans several sections
- **WHEN** a visitor asks for a detailed introduction to a topic and current readable material contains distinct relevant sections covering different aspects of it
- **THEN** the assistant selects complementary excerpts from more than one relevant section within its hard limits and keeps each excerpt's source identity and location

#### Scenario: Label matches but body uses different wording
- **WHEN** a topic matches an entry's current tag but its body uses different words to explain that topic and vector retrieval is unavailable
- **THEN** bounded lexical fallback considers that entry's current body or READY file text as candidate evidence, and includes it only if the text supports the question

#### Scenario: Label alone provides no factual support
- **WHEN** a tag matches the question but its entry's current body and READY file text do not support an answer
- **THEN** the assistant does not use the tag name as factual evidence and returns no evidence if no other current evidence is suitable

### Requirement: Factual claims map to verifiable current excerpts
The assistant SHALL publish factual answers as bounded claims with server-validated citations to the current request's evidence, with no more than six sourced claims in one answer. Every published claim MUST identify at least one supporting excerpt and the response MUST include the excerpt, current version identity and in-site source location. The server SHALL validate each claim independently so a rejected claim does not discard other independently supported claims. A quote being present in an excerpt or sharing words with a claim SHALL NOT by itself establish that the quote supports the claim. The server MUST withhold claims with detectable reversals of negation, numbers, units, conditions, comparisons or scope relative to their cited excerpts. Unknown citation identifiers, invalid response structure, stale sources and unsupported or empty claims MUST NOT be published as factual answers. If support for a paraphrase remains uncertain, the assistant SHALL use only an exact current authorized quotation that itself addresses the question, presented as an inspectable source rather than a verified paraphrase. If no supported claim or useful quotation remains, it SHALL return a controlled no-evidence outcome.

#### Scenario: Answer with distinct sourced claims
- **WHEN** current evidence supports two distinct conclusions and the model returns valid claim-to-source mappings
- **THEN** the response exposes each conclusion with its corresponding excerpt and source link

#### Scenario: Citation exists but evidence does not support a claim
- **WHEN** the model attaches an existing source number to a conclusion that cannot be supported by that excerpt under the assistant's validation rules
- **THEN** the assistant withholds that factual claim and returns a controlled insufficient-evidence outcome if no independently supported claim or useful original quotation remains

#### Scenario: Source changes during generation
- **WHEN** a cited entry revision, file version or visitor authorization changes before publication
- **THEN** the assistant discards the result without exposing the stale excerpt or answer

#### Scenario: Negation is reversed despite overlapping words
- **WHEN** an excerpt states “AOF 不能保证零丢失” but a model claim states “AOF 能保证零丢失” while citing that excerpt
- **THEN** the assistant rejects the contradictory claim even though the quote is authentic and most words overlap

#### Scenario: Number, condition or scope is reversed
- **WHEN** a model claim changes a cited numeric value or unit, reverses a comparison, removes a condition that limits the cited conclusion, or turns a limited statement into an unconditional or universal one
- **THEN** the assistant withholds that claim and does not present its citation as proof of the altered conclusion

#### Scenario: Support cannot be established
- **WHEN** a current excerpt is relevant but the server cannot determine whether a model's paraphrase is supported
- **THEN** the assistant publishes no factual paraphrase and shows only an exact, useful current authorized quotation for manual inspection or returns no evidence

#### Scenario: Valid and contradictory claims appear together
- **WHEN** the model returns one independently supported claim and another claim that reverses a cited condition or negation
- **THEN** the assistant publishes the supported claim with its current source, withholds the contradictory claim, and does not imply that the rejected claim was verified

## ADDED Requirements

### Requirement: Metadata-only revisions reuse current vector embeddings
When an entry's category, tags or source URL change but its title, body, current file version, file readiness state, file text and embedding profile remain unchanged, the vector indexer SHALL reuse the existing embeddings and MUST NOT send unchanged text to the embedding provider again. It SHALL associate reusable vectors with the entry's new revision before they can serve vector answers. Until that association is current, stale-revision vectors MUST be excluded; the assistant SHALL use bounded current lexical retrieval or return no evidence. A change to indexed text, current file version, file readiness state or embedding profile SHALL continue to invalidate or rebuild affected embeddings under the existing authorization and version rules.

#### Scenario: Only category or tags change
- **WHEN** the owner saves an entry after changing only its category or tags
- **THEN** unchanged body and file embeddings are reused without an embedding API call and vector results become available only with the new current revision

#### Scenario: Source link changes while text stays the same
- **WHEN** the owner changes only an entry's source URL
- **THEN** the indexer advances the vector source revision without recomputing embeddings for unchanged text

#### Scenario: Reassociation has not completed
- **WHEN** a metadata-only save has committed but reusable vectors still identify the prior revision
- **THEN** those vectors do not appear in answers and the assistant may use only current lexical evidence until reassociation completes

#### Scenario: Indexed content changes
- **WHEN** the title, body, current file text or embedding profile changes
- **THEN** old vectors do not appear as current evidence and the indexer creates embeddings for the changed content before serving it as current vector evidence
