-- A ride may start (or end) at an address the guest typed instead of the airport or station on
-- the fare. The price stays the fare's fixed price; the partner sees the address and can decline
-- a trip that lies outside its service area (UC-07).
alter table booking_items add column if not exists pickup_address text
  check (pickup_address is null or length(pickup_address) between 3 and 200);
