import { SectionTabs } from "../../../shared/ui/SectionTabs";
import { useAccount } from "../../accounts/session";

const bookingLinks = [
  ["/rooms", "Reserve a room"],
  ["/rooms/reservations", "My reservations"],
] as const;

const hallLinks = [
  ["/rooms/halls", "Request a hall"],
  ["/rooms/hall-requests", "My hall requests"],
] as const;

const managementLinks = [
  ["/room-management", "Rooms"],
  ["/room-management/reservations", "Reservations"],
  ["/room-management/hall-requests", "Hall requests"],
  ["/room-management/closures", "Closures"],
  ["/room-management/policy", "Booking limits"],
] as const;

export function RoomNavigation({ staff = false }: { staff?: boolean }) {
  const account = useAccount().data;
  const links = staff
    ? managementLinks
    : [...bookingLinks, ...(account?.role === "advisor" || account?.clubHead ? hallLinks : [])];

  return <SectionTabs label={staff ? "Room management" : "Room booking"} links={links} />;
}
