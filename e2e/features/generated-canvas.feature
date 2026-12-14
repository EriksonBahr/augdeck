@canvas @plugin @mcp
Feature: The agent sketches a design on a canvas from a plain request
  F46, C3 `ui_canvas_open`, `plugin/skills`. The operator asks in plain words, never naming a tool;
  the agent has only AugDeck's instructions and skills to go on. Three layers decide, as for live
  panels: health and behaviour are measured in the page without any model, and a judge answers a
  fixed yes/no rubric from each board drawn at its own size, the whole canvas fitted, and the
  boards' text. Screens match board titles loosely; a flow is "<from> > <to>"; a variation is a
  knob option or a board, and "name: a, b" a knob of that name shared by the boards; "-" means none.

  @generative
  Scenario Outline: A canvas for the <rubric> request
    Given AugDeck is running
    And a session "studio" is ready in "studio"
    When I ask "studio" in plain words for "<request>", judged by the "<rubric>" rubric
    Then "studio" opens a canvas for it
    And the generated canvas is kept as "<kept>" when the request asks for it
    And the generated canvas is healthy
    And the generated canvas has a board for each of "<screens>"
    And a link on the generated canvas leads "<flow>" when the request implies a flow
    And the generated canvas varies "<variations>", and each knob changes what a board shows
    When I pan and zoom the generated canvas
    Then looking around the generated panel costs no turn
    And the judge finds the generated panel meets its rubric

    Examples:
      | rubric     | screens                             | flow             | variations         | kept                    | request                                                                                                                                                                              |
      | wireframe  | cart, shipping, payment             | cart > shipping  | mobile, desktop    | -                       | Sketch a wireframe of a checkout flow next to the terminal, with cart, shipping and payment steps I can step through, and both a mobile and a desktop view.                          |
      | onboarding | welcome, habits, reminders, all set | welcome > habits | theme: light, dark | a folder in the project | Design the onboarding of a habit tracker app and keep it in the project: four phone screens, Welcome, Pick habits, Reminders and All set, that I can tap through, in light and dark. |
      | options    | -                                   | -                | -                  | -                       | Next to the terminal, show me two or three different layouts for the home screen of a recipe app side by side, so I can compare them before we build one.                            |
