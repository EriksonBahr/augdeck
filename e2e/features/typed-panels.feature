@panels @mcp
Feature: The agent draws typed panels next to its terminal
  F08, F10, C3. A panel belongs to the session that drew it, shows in the context dock and is
  updated in place by its id.

  @smoke
  Scenario: A task list follows the agent's updates in place
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the task list "plan" titled "Release plan" with:
      | task          | status |
      | write notes   | done   |
      | tag release   | doing  |
      | publish notes | todo   |
    Then "alpha" shows the panel "Release plan"
    And the panel "plan" lists:
      | task          | status |
      | write notes   | done   |
      | tag release   | doing  |
      | publish notes | todo   |
    When I ask "alpha" to mark "tag release" as "done" in the task list "plan"
    Then the panel "plan" lists:
      | task          | status |
      | write notes   | done   |
      | tag release   | done   |
      | publish notes | todo   |
    And the panel "plan" has exactly one tab

  Scenario: Progress shows its count, also on the collapsed rail
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the progress "build" titled "Build" at 3 of 8
    Then "alpha" shows the panel "Build"
    And the progress "build" reads "3/8 files"
    And the collapsed context rail reads "3/8"

  Scenario: A kind AugDeck lacks still renders, and becomes a report to file
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the generic panel "gauge" titled "Coverage gauge"
    Then "alpha" shows the panel "Coverage gauge"
    And the panel "gauge" renders as a "other" panel
    And AugDeck has 1 report to file
    When I open the reports
    Then the reports list one report of a missing "circular gauge" component

  Scenario: A diff the agent sends gets the summary, without scope or refresh
    F37, C3 4.1.0: only path and unified per file; the viewer derives the rest.
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the diff "pr-7" titled "PR 7" changing "src/app.ts"
    Then "alpha" shows the panel "PR 7"
    And the diff lists "src/app.ts" as "modified"
    And the diff summary reads "1 file +1 −1"
    And the diff has no scope or refresh
    When I open "src/app.ts" in the diff
    Then the diff shows "export const answer = 2;"

  Scenario: Removing a panel takes its tab away
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the progress "build" titled "Build" at 1 of 4
    Then "alpha" shows the panel "Build"
    When I ask "alpha" to remove the panel "build"
    Then the panel "build" is gone
    And the context dock shows no panels

  Scenario: Each session shows only its own panels
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the progress "build" titled "Build" at 2 of 5
    Then "alpha" shows the panel "Build"
    Given a session "beta" is ready in "beta"
    Then the context dock shows no panels
    When I switch to "alpha"
    Then "alpha" shows the panel "Build"
