-- The branch an agent session was briefed with, or has moved its agent to since.
-- The branch guard holds the agent to it, also after a restart.
ALTER TABLE agent_sessions ADD COLUMN briefed_branch TEXT;
