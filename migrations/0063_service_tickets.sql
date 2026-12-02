BEGIN;
CREATE TABLE service_ticket_assignments (
  carrier_id integer NOT NULL REFERENCES clients(id),
  broker_id integer NOT NULL REFERENCES brokers(id),
  active boolean NOT NULL DEFAULT true,
  assigned_by varchar NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(carrier_id,broker_id)
);
CREATE TABLE service_tickets (
  id serial PRIMARY KEY,
  ticket_number varchar(100) NOT NULL,
  carrier_id integer NOT NULL REFERENCES clients(id),
  broker_id integer NOT NULL REFERENCES brokers(id),
  submitted_by integer NOT NULL REFERENCES carrier_portal_users(id),
  date_of_service date NOT NULL,
  hours numeric(12,2) NOT NULL CHECK(hours>0),
  rate numeric(12,2) NOT NULL CHECK(rate>0),
  fuel_surcharge numeric(12,2) NOT NULL DEFAULT 0 CHECK(fuel_surcharge>=0),
  total numeric(16,2) NOT NULL CHECK(total>0),
  status varchar(30) NOT NULL DEFAULT 'pending_broker' CHECK(status IN ('pending_broker','approved','edited','rejected','processing','paid')),
  rejection_note text,
  edit_note text,
  original_hours numeric(12,2) NOT NULL,
  original_rate numeric(12,2) NOT NULL,
  original_total numeric(16,2) NOT NULL,
  document_url text NOT NULL,
  document_name varchar(255) NOT NULL,
  document_type varchar(100) NOT NULL,
  funding_invoice_id integer REFERENCES invoices(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_tickets_carrier_broker_number_unique UNIQUE(carrier_id,broker_id,ticket_number)
);
CREATE INDEX service_tickets_broker_queue ON service_tickets(broker_id,status,created_at DESC);
CREATE INDEX service_tickets_carrier_search ON service_tickets(carrier_id,ticket_number);
CREATE INDEX service_tickets_staff_queue ON service_tickets(status,created_at DESC);
CREATE TABLE service_ticket_status_history (
  id serial PRIMARY KEY,
  ticket_id integer NOT NULL REFERENCES service_tickets(id),
  old_status varchar(30),
  new_status varchar(30) NOT NULL,
  changed_by_user_id varchar NOT NULL,
  changed_by_role varchar(30) NOT NULL,
  note text,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX service_ticket_history_ticket ON service_ticket_status_history(ticket_id,id);
CREATE TABLE service_ticket_email_outbox (
  id serial PRIMARY KEY,
  history_id integer NOT NULL UNIQUE REFERENCES service_ticket_status_history(id),
  recipient varchar(254) NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE FUNCTION retain_service_ticket_records() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Service tickets and their history must be retained'; END;
$$;
CREATE TRIGGER service_tickets_no_delete BEFORE DELETE ON service_tickets FOR EACH ROW EXECUTE FUNCTION retain_service_ticket_records();
CREATE TRIGGER service_ticket_history_immutable BEFORE UPDATE OR DELETE ON service_ticket_status_history FOR EACH ROW EXECUTE FUNCTION retain_service_ticket_records();
CREATE FUNCTION guard_service_ticket_updates() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('rejected','paid') THEN
    RAISE EXCEPTION 'Terminal service tickets cannot be modified';
  END IF;
  IF (OLD.original_hours,OLD.original_rate,OLD.original_total,OLD.carrier_id,OLD.broker_id,OLD.submitted_by,OLD.ticket_number,OLD.date_of_service,OLD.document_url,OLD.created_at)
    IS DISTINCT FROM
    (NEW.original_hours,NEW.original_rate,NEW.original_total,NEW.carrier_id,NEW.broker_id,NEW.submitted_by,NEW.ticket_number,NEW.date_of_service,NEW.document_url,NEW.created_at) THEN
    RAISE EXCEPTION 'Original ticket submission is immutable';
  END IF;
  IF NOT ((OLD.status='pending_broker' AND NEW.status IN ('approved','edited','rejected'))
    OR (OLD.status IN ('approved','edited') AND NEW.status='processing')
    OR (OLD.status='processing' AND NEW.status='paid')) THEN
    RAISE EXCEPTION 'Invalid service ticket transition';
  END IF;
  IF (NEW.status='edited' AND NULLIF(btrim(NEW.edit_note),'') IS NULL)
    OR (NEW.status='rejected' AND NULLIF(btrim(NEW.rejection_note),'') IS NULL) THEN
    RAISE EXCEPTION 'Broker decision requires a note';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER service_tickets_update_guard BEFORE UPDATE ON service_tickets FOR EACH ROW EXECUTE FUNCTION guard_service_ticket_updates();
COMMIT;
