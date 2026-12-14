@feedback @mcp
Feature: The agent's reports wait for me to file them
  F24, F35, C3 `ui_feedback`. A report the agent files is offered as a prefilled GitHub issue the
  operator reviews; nothing leaves the machine unless the operator submits the form. GitHub is
  never contacted by these scenarios.

  Scenario: A report is offered as a prefilled issue that names nothing local
    Given AugDeck files reports against "example-org/example-repo"
    And AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to report a missing circular gauge
    Then AugDeck has 1 report to file
    When I open the reports
    Then the reports list the missing circular gauge
    When I review the report on GitHub
    Then a prefilled issue "[missing_component] No circular gauge to show a single ratio at a glance" would open in "example-org/example-repo", naming no session or folder
    And AugDeck has no report to file

  @fixme
  Scenario: A report I ask for opens as a prefilled issue at once
    Known bug: `window.open` with `noopener` answers `null` for a tab it opened, so the list opens beside the tab and the report stays pending.
    C3 4.3.0 `open`, C1 3.3.0 `feedback.open`, C6 5.3.0.
    Given AugDeck files reports against "example-org/example-repo"
    And AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to open an issue about a missing circular gauge
    Then a prefilled issue "[missing_component] No circular gauge to show a single ratio at a glance" would open in "example-org/example-repo", naming no session or folder
    And AugDeck has no report to file

  Scenario: Dismissing a report takes it off the list
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to report a missing circular gauge
    Then AugDeck has 1 report to file
    When I open the reports
    And I dismiss the report
    Then AugDeck has no report to file

  Scenario: With reports kept to itself, AugDeck offers none
    Given AugDeck keeps reports to itself
    And AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to report a missing circular gauge
    Then AugDeck has no report to file
