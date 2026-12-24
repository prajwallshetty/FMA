import Link from "next/link";
import { BedDouble, Building2, DoorOpen, KeyRound, MapPin } from "lucide-react";
import { cn } from "cn";
import { formatMoney } from "@/lib/format";
import { titleCase } from "@/lib/format";

export type PropertyCardData = {
  id: string;
  name: string;
  type: string;
  city: string;
  addressLine1: string;
  postcode: string;
  isListed: boolean;
  archivedAt: Date | null;
  images: { id: string; altText: string | null }[];
  landlord: { contactName: string; companyName: string | null };
  stats: { rooms: number; beds: number; occupied: number; available: number; occupancy: number };
  rent: { min: number; max: number } | null;
};

function Stat({ icon: Glyph, value, label }: { icon: typeof DoorOpen; value: number; label: string }) {
  return (
    <div className="min-w-0">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <Glyph className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate text-[0.7rem] font-medium">{label}</span>
      </span>
      <span className="tabular mt-0.5 block text-sm font-bold text-primary">{value}</span>
    </div>
  );
}

/**
 * Portfolio card: cover photo, address, landlord, an occupancy meter and the
 * three numbers people actually scan for. The whole card is one link.
 */
export function PropertyCard({ property, href }: { property: PropertyCardData; href: string }) {
  const { stats } = property;
  const cover = property.images[0];
  const rent = property.rent ? (property.rent.min === property.rent.max ? formatMoney(property.rent.min) : `${formatMoney(property.rent.min)} – ${formatMoney(property.rent.max)}`) : "—";
  const meterTone = stats.occupancy >= 90 ? "bg-success-solid" : stats.occupancy >= 50 ? "bg-brand" : "bg-warning-solid";
  return (
    <Link
      href={href}
      className="group/card flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card transition-colors hover:border-brand/45"
    >
      <div className="bg-brand-gradient-soft relative flex h-36 items-center justify-center overflow-hidden">
        {cover ? (
          // Signed URLs expire, so the image is fetched through the authorized
          // redirect route rather than embedded directly.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/photos/property/${cover.id}`} alt={cover.altText ?? ""} className="size-full object-cover" loading="lazy" />
        ) : (
          <Building2 className="size-10 text-brand/35" aria-hidden />
        )}
        <span className="absolute top-3 left-3 rounded-full bg-card/90 px-2.5 py-1 text-[0.7rem] font-semibold text-primary backdrop-blur-sm">{titleCase(property.type)}</span>
        {property.archivedAt ? (
          <span className="absolute top-3 right-3 rounded-full bg-neutral-soft px-2.5 py-1 text-[0.7rem] font-semibold text-muted-foreground">Archived</span>
        ) : (
          !property.isListed && <span className="absolute top-3 right-3 rounded-full bg-card/90 px-2.5 py-1 text-[0.7rem] font-semibold text-muted-foreground backdrop-blur-sm">Unlisted</span>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4">
        <h3 className="font-heading truncate text-base font-bold tracking-tight text-primary">{property.name}</h3>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <MapPin className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {property.addressLine1}, {property.postcode} {property.city}
          </span>
        </p>
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <KeyRound className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{property.landlord.companyName ?? property.landlord.contactName}</span>
        </p>

        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">Occupancy</span>
            <span className="tabular font-bold text-primary">{stats.occupancy}%</span>
          </div>
          <div className="h-2 rounded-full bg-muted">
            <div className={cn("h-2 rounded-full", meterTone)} style={{ width: `${stats.occupancy}%` }} />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3 border-t border-border pt-3.5">
          <Stat icon={DoorOpen} value={stats.rooms} label="Rooms" />
          <Stat icon={BedDouble} value={stats.beds} label="Beds" />
          <Stat icon={BedDouble} value={stats.available} label="Available" />
        </div>

        <p className="mt-3.5 text-xs text-muted-foreground">
          Monthly rent <span className="tabular font-bold text-primary">{rent}</span>
        </p>
      </div>
    </Link>
  );
}
