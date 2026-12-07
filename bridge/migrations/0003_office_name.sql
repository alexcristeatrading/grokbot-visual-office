-- Office display name (user-visible). Internal ids and Worker URLs stay unchanged.
CREATE TABLE office_meta (
  id   TEXT PRIMARY KEY CHECK (id = 'office'),
  name TEXT NOT NULL
);
INSERT INTO office_meta (id, name) VALUES ('office', 'Ufficio del Socio Supremo Alex');
