@sessions @groups @fleet @panels @panels-app @persistence @history
Feature: Journey: a release morning
  One operator's sitting across areas: a group for the release, a plan the agent keeps, a live
  panel that answers clicks, a restart in the middle, and the side session archived at the end.

  @journey
  Scenario: Plan in a group, answer a click, restart, carry on, archive the side session
    Given AugDeck is running
    And a project folder "api"
    When I open a session "api" in "api" inside the group "release"
    Then "api" is ready
    Given a session "docs" is ready in "docs"
    When I ask "docs" to show the live "counter" panel "reviews" with state '{"count": 0}', reporting clicks back
    And I tell "docs" to add 1 to "count" whenever "reviews" reports "bump"
    And I click "Bump" in the panel "reviews"
    Then AugDeck hears the action "bump" from "docs"
    And the click reached "docs" and it took a turn
    And the panel "reviews" shows "Count: 1"
    When I switch to "api"
    And I ask "api" to show the task list "plan" titled "Release plan" with:
      | task        | status |
      | write notes | doing  |
      | tag release | todo   |
    Then "api" shows the panel "Release plan"
    When I select the group "release"
    Then the fleet is scoped to "release"
    And the fleet lists only "api"
    When I show the whole fleet
    And I tell "api" the secret word "kestrel"
    And AugDeck restarts
    Then the page shows AugDeck connected with 2 sessions
    And the group "release" shows 1 session
    And "api" is ready
    And the panel "plan" lists:
      | task        | status |
      | write notes | doing  |
      | tag release | todo   |
    When I ask "api" to mark "write notes" as "done" in the task list "plan"
    Then the panel "plan" lists:
      | task        | status |
      | write notes | done   |
      | tag release | todo   |
    When I ask "api" to show the secret word as its goal
    Then the fleet shows the goal "kestrel" for "api"
    When I switch to "docs"
    Then "docs" is ready
    And the panel "reviews" shows "Count: 1"
    When I archive "docs" from its tab menu
    Then "docs" is gone from the tab strip and the fleet
    And 1 Claude Code process runs under AugDeck
    And the tab of "api" is the active one
