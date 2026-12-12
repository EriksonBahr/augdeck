@diff
Feature: The operator reads the session folder's git diff on demand
  F37, F38, C1, C6. The leader key or the palette asks AugDeck for the diff of the session's folder;
  the panel summarizes first, opens a file on request and keeps the operator's viewed marks.

  Scenario: The working tree's diff follows the folder, file by file
    Given AugDeck is running
    And a git project folder "repo" with a commit
    And a session "alpha" is ready in "repo"
    When I change the file "src/app.ts" in "repo"
    And I ask for the diff with the leader key
    Then the diff lists "src/app.ts" as "modified"
    And the diff scope is "Uncommitted"
    And the diff reads "0 of 1 viewed"
    When I open "src/app.ts" in the diff
    Then the diff shows "export const changed = true;"
    When I mark "src/app.ts" as viewed
    Then the diff reads "1 of 1 viewed"
    When I add the file "notes.md" in "repo"
    And I refresh the diff
    Then the diff lists "notes.md" as "added"
    And the diff reads "1 of 2 viewed"
    When I expand the panel "augdeck-diff"
    Then the panel "augdeck-diff" is expanded
    And the diff puts the files beside the chosen one
    When I close the expanded panel with esc
    Then the panel "augdeck-diff" is back in the dock

  Scenario: The branch scope compares with the default branch, commits included
    Given AugDeck is running
    And a git project folder "repo" with a commit
    And I start a branch "feature" in "repo"
    And I add the file "lib/feature.ts" in "repo"
    And I commit everything in "repo"
    And a session "alpha" is ready in "repo"
    When I change the file "src/app.ts" in "repo"
    And I ask for the diff from the palette with "Diff: branch changes"
    Then the diff scope is "Branch"
    And the diff lists "lib/feature.ts" as "added"
    And the diff lists "src/app.ts" as "modified"
    When I pick the "Uncommitted" scope of the diff
    Then the diff scope is "Uncommitted"
    And the diff lists "src/app.ts" as "modified"
    And the diff does not list "lib/feature.ts"

  Scenario: A folder outside git says so and draws no panel
    Given AugDeck is running
    And a session "alpha" is ready in "plain"
    When I ask for the diff with the leader key
    Then the dock says there is no diff because "this folder is not in a git repository"
    And the context dock shows no panels
