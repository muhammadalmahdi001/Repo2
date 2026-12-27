"""High-cycle fatigue screening for steels (stress-life). Units: MPa.

Endurance limit and Marin surface factors follow Shigley's Mechanical Engineering Design.
This is a screening estimate for smooth, constant-amplitude loading, not a certification check.
"""
import math

# Minimum ultimate strengths for thin sections. Check the certificate of the actual steel.
ULTIMATE = {"s235": 360, "s355": 470, "ss304": 515}

# Marin surface factor ka = a * Su**b
SURFACE = {
    "ground": (1.58, -0.085),
    "machined": (4.51, -0.265),
    "hot-rolled": (57.7, -0.718),
    "forged": (272.0, -0.995),
}


def endurance(material, surface="machined", other=1.0):
    """Corrected endurance limit. `other` lumps size, load, temperature and reliability factors."""
    if material not in ULTIMATE:
        known = ", ".join(sorted(ULTIMATE))
        raise ValueError(f"Fatigue data exists only for steels: {known}")
    if surface not in SURFACE:
        raise ValueError("Surface must be one of " + ", ".join(SURFACE))
    if not 0 < other <= 1:
        raise ValueError("The extra factor must be above 0 and at most 1")
    ultimate = ULTIMATE[material]
    a, b = SURFACE[surface]
    return min(1.0, a * ultimate**b) * other * 0.5 * ultimate


def cycle(peak, ratio):
    """Amplitude and mean for a load cycling between ratio * peak and peak."""
    if not -1 <= ratio < 1:
        raise ValueError("The load ratio R must be from -1 up to, but not including, 1")
    return abs(peak) * (1 - ratio) / 2, peak * (1 + ratio) / 2


def safety(amplitude, mean, limit, ultimate, yield_strength):
    """Factors against infinite life (Goodman, Soderberg, Gerber) and first-cycle yield."""
    tension = max(mean, 0.0)  # compressive mean stress is not credited
    a, m = amplitude / limit, tension / ultimate
    if a == 0 and m == 0:
        return {"goodman": None, "soderberg": None, "gerber": None, "yield": None}
    soderberg = a + tension / yield_strength
    if a == 0:
        gerber = 1 / m
    elif m == 0:
        gerber = 1 / a
    else:
        gerber = (-a + math.sqrt(a * a + 4 * m * m)) / (2 * m * m)
    total = amplitude + abs(mean)
    return {
        "goodman": 1 / (a + m),
        "soderberg": 1 / soderberg,
        "gerber": gerber,
        "yield": yield_strength / total,
    }


def life(amplitude, mean, limit, ultimate):
    """Cycles to failure from Basquin's line between 1e3 and 1e6 cycles. None means no limit found."""
    if mean >= ultimate:
        return 0.0
    reversed_amplitude = amplitude / (1 - max(mean, 0.0) / ultimate)  # Goodman equivalent
    if reversed_amplitude <= limit:
        return None
    strength_1000 = 0.9 * ultimate
    if reversed_amplitude >= strength_1000:
        return 0.0  # below 1000 cycles: outside this method
    a = strength_1000**2 / limit
    b = -math.log10(strength_1000 / limit) / 3
    return (reversed_amplitude / a) ** (1 / b)
