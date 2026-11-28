"""Shared cues for public stakes and incidental assertion errors."""
import re

INCIDENTAL = re.compile(
    r"\b(?:typo|misspell\w*|misstated the (?:name|title)|mislabeled|mislabelled|axis labels?|chart labels?|"
    r"label(?:l)?ed (?:as )?['“\"]|(?:image|graphic|chart) (?:reads|shows the (?:label|caption)))", re.I
)

PUBLIC_STAKES = (
    (re.compile(r"\b(?:nasdaq(?:-100)?|s&p\s*500|dow jones|stock markets?|market (?:value|decline|crash|loss)|"
                r"inflation|unemployment|economic growth|interest rates|gdp|tax rates?|employment|job growth|construction jobs?|population.{0,40}has a job)\b", re.I),
     "Give readers the measure, the comparison period, and any limits on what it shows."),
    (re.compile(r"\b(?:ipcc|climate (?:science|change|risk|assessment|projections?|predictions?)|carbon emissions|"
                r"vaccin\w*|public health|epidemic|pandemic)\b", re.I),
     "Explain what the assessment actually found and what a change to its assumptions means."),
    (re.compile(r"\b(?:vot\w*|ballots?|elections?|polling places?|polling hours?|certif\w*|"
                r"courts?|judges?|ruling|lawful authority|absolute right|statutory|constitution\w*|criminal charges?|"
                r"pardon\w*|felon\w*|briber\w*|fraud\w*|murder\w*|indict\w*)\b", re.I),
     "Give readers the specific record that establishes what happened and who was responsible."),
    (re.compile(r"\b(?:public safety|deaths?|fatalit\w*|explosi\w*|detonat\w*|military|war|"
                r"airstrikes?|missiles?|drones?|nuclear|deport\w*|border crossings?|immigration|immigrants?|"
                r"government (?:spending|shutdown|program)|human rights|space missions?|public benefits|medicaid|medicare|social security|food stamps)\b", re.I),
     "State what the source establishes and qualify details the record leaves open."),
)

IMPLIED_CAPTION = re.compile(r"\b(?:implied|inferred) by (?:the |a )?(?:quote\w*|image|caption|meme)", re.I)
ATTRIBUTED_EXPECTATION = re.compile(r"\b(?:expects?|hopes?|intends?|wanted|wants?|believes?) (?:to|that)\b", re.I)


def is_incidental(assertion: str, *, has_images: bool = False) -> bool:
    return bool(INCIDENTAL.search(assertion) or (
        has_images and IMPLIED_CAPTION.search(assertion) and ATTRIBUTED_EXPECTATION.search(assertion)
    ))
