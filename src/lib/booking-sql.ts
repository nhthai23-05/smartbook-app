// SQL fragments shared by the pages that list bookings. A booking owns several room and
// ride items (report section 4.3.2.7); the lists show them as one line, "Deluxe × 2,
// Family, Xe đưa đón ×1".
export const ROOM_SUMMARY_JOIN = `
  left join lateral (
    select concat_ws(
             ', ',
             (select string_agg(
                       case when i.quantity > 1 then r.name || ' × ' || i.quantity else r.name end,
                       ', ' order by i.created_at, r.name, i.id
                     )
              from booking_items i
              join room_types r on r.id = i.room_type_id
              where i.booking_id = b.id and i.item_type = 'ROOM'),
             (select 'Xe đưa đón × ' || count(*)
              from booking_items i
              where i.booking_id = b.id and i.item_type = 'RIDE'
              having count(*) > 0)
           ) as room_name
  ) items on true`;

// Only online guest orders created in this browser can be paid or viewed without
// login. Walk-ins and bookings whose owner was deleted never receive this grant.
export const GUEST_BOOKING_ACCESS = `(
  b.user_id is null and b.channel = 'ONLINE' and exists (
    select 1 from booking_events e
    where e.booking_id = b.id and e.event_type = 'created'
      and e.created_at > now() - interval '24 hours'
      and e.metadata->>'guestHash' = $3::text
  )
)`;
