-- Runs once, when the postgres volume is first created (docker-entrypoint-initdb.d).
-- Besides the dev database (POSTGRES_DB), create the throwaway ones the test suites expect
-- by default, so TEST_DATABASE_URL and `pnpm e2e` work against this container as they are.
-- Their schemas are wiped on every test run: never keep anything in them.

CREATE DATABASE akonta_test OWNER akonta;
CREATE DATABASE akonta_e2e OWNER akonta;
