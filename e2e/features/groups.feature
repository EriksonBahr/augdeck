@groups @fleet
Feature: Groups gather sessions and scope the fleet
  F29, F30, F36, C6, C4 rule 3. A group is a folder of sessions: its tab counts them and names the
  one on the terminal, a grouped session lives only in the fleet, selecting the group scopes the
  fleet to it, and removing it loosens its sessions without ending any.

  Scenario: A session opened in a new group is born inside it
    Given AugDeck is running
    And a project folder "alpha"
    When I open a session "alpha" in "alpha" inside the group "release"
    Then the group "release" shows 1 session
    And the group "release" names "alpha"
    And "alpha" sits inside the group "release"
    And "alpha" is ready

  Scenario: Selecting a group scopes the fleet; a loose tab brings the whole fleet back
    Given AugDeck is running
    And a session "beta" is ready in "beta"
    And a project folder "alpha"
    When I open a session "alpha" in "alpha" inside the group "release"
    And I select the group "release"
    Then the fleet is scoped to "release"
    And the fleet lists only "alpha"
    When I switch to "beta"
    Then the fleet is not scoped
    And the fleet lists only "alpha" and "beta"
    When I select the group "release"
    And I show the whole fleet
    Then the fleet is not scoped
    And the fleet lists only "alpha" and "beta"

  Scenario: A group tab brings back its last used session, and the fleet switches inside the group
    Given AugDeck is running
    And a session "docs" is ready in "docs"
    And a project folder "alpha"
    And a project folder "beta"
    When I open a session "alpha" in "alpha" inside the group "release"
    Then "alpha" is ready
    When I open a session "beta" in "beta" inside the group "release"
    Then "beta" is ready
    And the group "release" shows 2 sessions
    And the group "release" names "beta"
    When I switch to "docs"
    And I close the "fleet"
    And I select the group "release"
    Then the "fleet" is open
    And the fleet is scoped to "release"
    And the fleet lists only "alpha" and "beta"
    And the terminal shows the session "beta"
    And the group "release" names "beta"
    When I switch to "alpha" from the fleet
    Then the terminal shows the session "alpha"
    And the group "release" names "alpha"
    And the fleet is scoped to "release"
    When I switch to "docs"
    And I select the group "release"
    Then the group "release" names "alpha"

  Scenario: The fleet row menu moves a session to another group and out of its own
    Given AugDeck is running
    And a project folder "alpha"
    When I open a session "alpha" in "alpha" inside the group "release"
    Then "alpha" is ready
    When I create the group "hotfix" from the tab strip menu
    And I move "alpha" to the group "hotfix" from its fleet row menu
    Then "alpha" sits inside the group "hotfix"
    And the group "release" shows 0 sessions
    And the group "hotfix" shows 1 session
    And the group "hotfix" names "alpha"
    And the fleet is scoped to "hotfix"
    When I rename "alpha" to "api" from its fleet row menu
    Then the group "hotfix" names "api"
    When I take "api" out of its group from its fleet row menu
    Then "api" is a loose session
    And the tab of "api" is the active one
    And the fleet is not scoped
    And the group "hotfix" shows 0 sessions
    And 1 Claude Code process runs under AugDeck

  Scenario: Removing a group with sessions asks, then leaves them loose and running
    Given AugDeck is running
    And a project folder "alpha"
    When I open a session "alpha" in "alpha" inside the group "release"
    Then "alpha" is ready
    When I remove the group "release" from its menu
    Then AugDeck asks before 1 session goes loose
    When I confirm the removal
    Then the group "release" is gone
    And "alpha" is a loose session
    And 1 Claude Code process runs under AugDeck
    And the fleet lists "alpha" as "idle"

  @no-agent
  Scenario: An empty group made from the strip menu survives a restart and goes without asking
    Given AugDeck is running
    When I create the group "later" from the tab strip menu
    Then the group "later" shows 0 sessions
    When AugDeck restarts
    Then the group "later" shows 0 sessions
    When I rename the group "later" to "someday" from its menu
    Then the group "someday" shows 0 sessions
    When I remove the group "someday" from its menu
    Then the group "someday" is gone
