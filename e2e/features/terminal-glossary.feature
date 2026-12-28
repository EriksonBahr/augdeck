@glossary
Feature: A label the agent coined explains itself in the terminal
  F49, C3 4.6.0. The agent declares what a label stands for; the terminal marks the label wherever
  it shows, and the meaning appears while the pointer rests on it.

  Scenario: The meaning of a declared label is under the pointer, also after a restart
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to declare that "zeta gap 7" means "the retry that never gives up"
    Then "alpha" has declared that "zeta gap 7" means "the retry that never gives up"
    And the terminal of "alpha" marks "zeta gap 7"
    When I rest the pointer on the mark of "zeta gap 7"
    Then the terminal explains "zeta gap 7" as "the retry that never gives up"
    When I move the pointer off the terminal
    Then the terminal explains nothing
    When AugDeck restarts
    Then "alpha" is ready
    And the terminal of "alpha" marks "zeta gap 7"
    And "alpha" has declared nothing since the restart
    When I rest the pointer on the mark of "zeta gap 7"
    Then the terminal explains "zeta gap 7" as "the retry that never gives up"
