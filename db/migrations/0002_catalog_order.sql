ALTER TABLE platforms ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN position INTEGER NOT NULL DEFAULT 0;

UPDATE platforms
SET position = CASE id
  WHEN 'steam' THEN 0
  WHEN 'riot' THEN 1
  WHEN 'epic' THEN 2
  WHEN 'battle-net' THEN 3
  WHEN 'other' THEN 4
  ELSE position
END;

UPDATE games
SET position = CASE id
  WHEN 'counter-strike-2' THEN 0
  WHEN 'dota-2' THEN 1
  WHEN 'call-of-duty-warzone' THEN 2
  WHEN 'pubg-battlegrounds' THEN 3
  WHEN 'brawlhalla' THEN 4
  WHEN 'league-of-legends' THEN 5
  WHEN 'valorant' THEN 6
  WHEN 'teamfight-tactics' THEN 7
  WHEN 'fortnite' THEN 8
  WHEN 'rocket-league' THEN 9
  WHEN 'fall-guys' THEN 10
  WHEN 'overwatch-2' THEN 11
  WHEN 'heroes-of-the-storm' THEN 12
  WHEN 'hearthstone' THEN 13
  WHEN 'roblox' THEN 14
  ELSE position
END;
