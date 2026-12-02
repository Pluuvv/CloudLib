\set ON_ERROR_STOP on
-- Run against capstone using the existing owner. Passwords are set privately by the operator.
DO $$ BEGIN
  IF current_database() <> 'capstone' THEN RAISE EXCEPTION 'WRONG_DATABASE'; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='cloudlib_app') THEN
    CREATE ROLE cloudlib_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='cloudlib_recovery_worker') THEN
    CREATE ROLE cloudlib_recovery_worker LOGIN CREATEDB CREATEROLE NOSUPERUSER NOREPLICATION;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('cloudlib_app','cloudlib_recovery_worker') AND rolsuper) THEN
    RAISE EXCEPTION 'UNSAFE_ROLE';
  END IF;
END $$;
GRANT cloudlib_app TO cloudlib_recovery_worker WITH ADMIN TRUE;
GRANT pg_signal_backend TO cloudlib_recovery_worker;
GRANT EXECUTE ON FUNCTION pg_control_system() TO cloudlib_recovery_worker;
GRANT CONNECT,CREATE ON DATABASE capstone TO cloudlib_app;
GRANT USAGE,CREATE ON SCHEMA public TO cloudlib_app;
-- Change ownership only of application objects in this database, never REASSIGN OWNED globally.
SELECT format('ALTER TABLE %I.%I OWNER TO cloudlib_app;', schemaname,tablename)
FROM pg_tables WHERE schemaname='public' \gexec
SELECT format('ALTER SEQUENCE %I.%I OWNER TO cloudlib_app;', schemaname,sequencename)
FROM pg_sequences WHERE schemaname='public' \gexec
