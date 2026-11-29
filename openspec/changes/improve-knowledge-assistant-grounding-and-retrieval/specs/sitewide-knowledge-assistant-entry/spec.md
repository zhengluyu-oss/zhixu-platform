## MODIFIED Requirements

### Requirement: Authorized visitors can open a sitewide assistant
The blog frontend SHALL offer a right-bottom assistant entry across ordinary site pages only after the account's knowledge access and assistant availability are confirmed. It MUST not expose a usable question interface or protected content while authorization is unknown, denied or unavailable. A transient network or capability-check failure after prior authorization SHALL suspend the visible assistant and retain its bounded conversation only in browser memory pending revalidation. It MUST NOT display protected turns or accept new questions while suspended. Confirmed logout, account change, permission loss or module-access denial MUST clear the retained conversation rather than restore it later.

#### Scenario: Authorized visitor navigates the site
- **WHEN** an active signed-in visitor with confirmed knowledge access visits the home, blog, about or knowledge pages
- **THEN** the same assistant entry remains discoverable without replacing the site's navigation

#### Scenario: Visitor is not authorized
- **WHEN** access has not been confirmed or is denied
- **THEN** the question composer and any prior private assistant content are absent from the visible interface

#### Scenario: Capability check has a transient failure
- **WHEN** a previously authorized visitor's periodic capability check times out or fails without a confirmed permission decision
- **THEN** the assistant hides its composer and protected turns, keeps the bounded conversation only in memory, and presents a non-sensitive retry state

#### Scenario: Same visitor's access is reconfirmed
- **WHEN** the suspended assistant later confirms the same signed-in visitor still has knowledge access and the assistant is available
- **THEN** the visitor can reopen the retained in-memory conversation and continue with fresh retrieval for a new question

#### Scenario: Access is explicitly revoked
- **WHEN** logout, account change, a denied capability result or another confirmed permission-loss signal occurs
- **THEN** the assistant clears all retained turns and source excerpts so later access cannot restore them
