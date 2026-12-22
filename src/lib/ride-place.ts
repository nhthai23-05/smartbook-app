// Fares are stored per area, so the property end of a route reads "Khu vực Phan Thiết".
// Guests and drivers should see the property's own name there. Safe for server and client.

/** "Khu vực Phan Thiết" becomes the hotel name; airports, stations and addresses stay as they are. */
export function placeName(place: string, hotelName: string) {
  return hotelName && /^khu vực\s/i.test(place.trim()) ? hotelName : place;
}

/** "Ga Phan Thiết → Hotel X"; a guest's own address replaces the hub when one was given. */
export function rideRoute(
  ride: { origin: string; destination: string; direction?: "to_property" | "from_property"; pickupAddress?: string | null },
  hotelName: string,
) {
  const direction =
    ride.direction ?? (/^khu vực\s/i.test(ride.origin.trim()) ? "from_property" : "to_property");
  const origin = direction === "to_property" && ride.pickupAddress ? ride.pickupAddress : placeName(ride.origin, hotelName);
  const destination =
    direction === "from_property" && ride.pickupAddress ? ride.pickupAddress : placeName(ride.destination, hotelName);
  return `${origin} → ${destination}`;
}
