@panels-app @plugin @mcp
Feature: The agent designs a live panel from a plain request
  F31, F32, C3, `plugin/skills`. The operator asks in plain words, never naming a tool; the agent
  has only AugDeck's instructions and skills to go on. Three layers decide: health and behaviour
  are measured in the page without any model, and a judge (a separate `claude -p`, no tools)
  answers a fixed yes/no rubric from screenshots and visible text. A capability list names the
  controls the request implies; "-" means none.

  @generative
  Scenario Outline: A live panel for the <rubric> request
    Given AugDeck is running
    And a session "studio" is ready in "studio"
    When I ask "studio" in plain words for "<request>", judged by the "<rubric>" rubric
    Then "studio" builds a live panel for it
    And the generated panel is healthy
    And the generated panel offers "<capabilities>", and each changes what it shows
    And looking around the generated panel costs no turn
    And a click on "<report back>" reaches "studio" when the request asks for it
    And the judge finds the generated panel meets its rubric

    Examples:
      | rubric    | capabilities                                                            | report back | request                                                                                                                                                                         |
      | wireframe | mobile, desktop, cart, shipping, payment                                | -           | Sketch a wireframe of a checkout flow next to the terminal, with cart, shipping and payment steps I can step through, and a switch between a mobile and a desktop view.          |
      | dashboard | all, open, closed                                                       | -           | Put a small dashboard of this week's support tickets next to the terminal, with made-up numbers and a filter for all, open and closed tickets.                                   |
      | checklist | run the tests, update the changelog, tag the version, publish the notes | -           | Give me a release checklist next to the terminal that I can tick off: run the tests, update the changelog, tag the version, publish the notes.                                   |
      | approval  | -                                                                       | Approve     | Show three candidate names for our command line tool next to the terminal, each with an Approve button, and when I approve one, have my pick come back to you so you can confirm it. |
