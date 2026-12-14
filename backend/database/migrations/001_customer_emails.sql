-- Customer emails: a per-repair switch for automatic status emails,
-- and an 'Email' entry type so sent emails show in the repair's history.
ALTER TABLE repair_order
  ADD COLUMN notify_customer BOOLEAN NOT NULL DEFAULT TRUE AFTER expected_done;

ALTER TABLE edit_history
  MODIFY change_type ENUM('Status','Note','Diagnosis','Photo','Part','Device','Email') NOT NULL;
