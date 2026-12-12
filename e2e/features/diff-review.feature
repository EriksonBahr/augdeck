@diff
Feature: The operator reviews a change in its diff panel and sends the comments to the session
  F39, C1 "Review", C3 4.2.0, C6 4.2.0. The agent's findings sit under their lines; the operator
  dismisses some, adds their own, and sends what is left to the session as one message.

  Scenario: The kept findings and my own comment reach the session as one message
    Given AugDeck is running
    And a git project folder "shop" with a commit
    And a session "alpha" is ready in "shop"
    When I ask "alpha" to review the change "pr-7" titled "cart fix" with the findings "KIWI" and "PLUM"
    And I tell "alpha" to answer my review with its capital words as its goal
    And I show the panel "pr-7"
    Then the diff shows the comment "KIWI" from Claude under its line
    And the diff shows the comment "PLUM" from Claude under its line
    And the review bar reads "0 yours, 2 from Claude"
    When I dismiss the comment "PLUM"
    And I comment "MANGO" on line 1 of "src/app.ts"
    Then the review bar reads "1 yours, 1 from Claude"
    When I send the review
    Then "alpha" took the review as one turn
    And the fleet shows the goal "KIWI MANGO" for "alpha"
    And the comment "KIWI" is "sent"
    And the comment "MANGO" is "sent"
    And the comment "PLUM" is "dismissed"

  Scenario: My comments on the working tree's diff outlive a refresh and a reload
    Given AugDeck is running
    And a git project folder "shop" with a commit
    And a session "alpha" is ready in "shop"
    When I change the file "src/app.ts" in "shop"
    And I ask for the diff with the leader key
    And I comment "Keep this flag." on line 2 of "src/app.ts"
    Then my comment "Keep this flag." on "src/app.ts" is "pending"
    When I add the file "notes.md" in "shop"
    And I ask for the diff with the leader key
    Then the diff lists "notes.md" as "added"
    And my comment "Keep this flag." on "src/app.ts" is "pending"
    When I reload the page
    And I show the panel "augdeck-diff"
    Then my comment "Keep this flag." on "src/app.ts" is "pending"

  Scenario: Sending to a session that is not running is refused and keeps the comments
    Given AugDeck is running
    And a git project folder "shop" with a commit
    And a session "alpha" is ready in "shop"
    When I change the file "src/app.ts" in "shop"
    And I ask for the diff with the leader key
    And I comment "Keep this flag." on line 2 of "src/app.ts"
    And I park "alpha" from the fleet
    Then "alpha" is parked
    When I show the panel "augdeck-diff"
    And I send the review
    Then Send says "the session is not running: start it and send again"
    And my comment "Keep this flag." on "src/app.ts" is "pending"
