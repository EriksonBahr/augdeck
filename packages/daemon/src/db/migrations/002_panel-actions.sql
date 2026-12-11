-- C5 1.3.0: footer actions of a panel (C1 1.10.0). NULL = no actions.
ALTER TABLE panels ADD COLUMN actions_json TEXT;
