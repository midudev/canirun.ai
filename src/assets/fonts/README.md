# Geist Sans and Geist Mono

The variable WOFF2 files come from the normal Latin builds of
`@fontsource-variable/geist` and `@fontsource-variable/geist-mono` 5.3.1
([SIL OFL 1.1](./OFL.txt)). The site uses weights starting at 400.
Keep the range in sync with `astro.config.mjs` when adding lighter text.

To regenerate, put both packages' `files/*-latin-wght-normal.woff2` in a
temporary directory. Run this there with FontTools 4.60.2 and Brotli,
then copy the two `*-latin.woff2` outputs here.

```python
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

for name in ("geist", "geist-mono"):
    src = TTFont(f"{name}-latin-wght-normal.woff2", recalcTimestamp=False)
    font = instantiateVariableFont(src, {"wght": (400, 900)})

    # 400 is the default. Keep the original heavier outlines to avoid
    # rounding their deltas when FontTools recalculates interpolation.
    for glyph, variations in src["gvar"].variations.items():
        font["gvar"].variations[glyph] = [
            v for v in variations if v.axes["wght"][1] > 0
        ]

    font.save(f"{name}-variable.woff2")
    subset.main([f"{name}-variable.woff2", "--flavor=woff2", "--unicodes=*",
                 "--layout-features=*", f"--output-file={name}-latin.woff2"])
```
