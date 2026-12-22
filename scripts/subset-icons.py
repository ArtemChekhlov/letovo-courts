"""Build the small local Material Symbols font. See docs/fonts.md for versions."""

from argparse import ArgumentParser
from string import ascii_lowercase, digits

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont


ICONS = set("""
    add alarm arrow_back arrow_forward calendar_add_on calendar_month check
    chevron_left chevron_right close dark_mode diversity_3 download error event
    event_available expand_more explore filter_list fitness_center group groups
    info keyboard_arrow_down keyboard_arrow_up local_fire_department location_on
    lock map near_me north notifications open_in_new person person_add refresh
    remove schedule search settings share sports sports_basketball sports_soccer
    sports_tennis sports_volleyball star stars timer trophy tune workspace_premium
""".split())


def build(source, destination):
    font = TTFont(source, recalcTimestamp=False)
    cmap = font.getBestCmap()
    chars = {cmap[ord(c)]: c for c in ascii_lowercase + digits + "_"}
    found = set()
    # Subsetting by letters alone would keep thousands of ligatures.
    for lookup in font["GSUB"].table.LookupList.Lookup:
        for table in lookup.SubTable:
            ligatures = getattr(getattr(table, "ExtSubTable", table), "ligatures", {})
            for first, rows in list(ligatures.items()):
                keep = []
                for row in rows:
                    key = "".join(chars.get(glyph, "?") for glyph in [first, *row.Component])
                    if key in ICONS:
                        found.add(key)
                        keep.append(row)
                if keep:
                    ligatures[first] = keep
                else:
                    del ligatures[first]
    if found != ICONS:
        raise ValueError(f"Missing icons: {sorted(ICONS - found)}")
    subsetter = subset.Subsetter()
    subsetter.populate(text="".join(sorted(found)))
    subsetter.subset(font)
    instantiateVariableFont(font, {"wght": 500, "opsz": 24, "GRAD": 0}, inplace=True)
    font.flavor = "woff2"
    font.save(destination)
    print(f"Generated {len(found)} icons in {destination}")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("source")
    parser.add_argument("destination")
    args = parser.parse_args()
    build(args.source, args.destination)
