"""Pydantic types shared by several routes."""

import re
from decimal import Decimal
from typing import Annotated, ClassVar, Self

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    PlainSerializer,
    StringConstraints,
    WithJsonSchema,
    model_validator,
)

MONEY_PATTERN = r"^-?\d{1,12}(\.\d{1,2})?$"
_CENT = Decimal("0.01")
_LIMIT = Decimal(10) ** 12


def parse_money(value: object) -> Decimal:
    """Accept a plain decimal string, or a Decimal from Python code. Never a JSON number."""
    if isinstance(value, str) and re.fullmatch(MONEY_PATTERN, value, re.ASCII):
        return Decimal(value)
    if isinstance(value, Decimal) and value.is_finite() and abs(value) < _LIMIT:
        cents = value.quantize(_CENT)
        if cents == value:
            return cents
    raise ValueError('Enter an amount as text with at most two decimal places, like "-12.50".')


def format_money(value: Decimal) -> str:
    # Adding zero turns -0.00 into 0.00.
    return f"{value + 0:.2f}"


Money = Annotated[
    Decimal,
    BeforeValidator(parse_money),
    PlainSerializer(format_money, return_type=str),
    WithJsonSchema({"type": "string", "pattern": MONEY_PATTERN, "examples": ["-12.50"]}),
]

# Postgres text cannot hold a NUL character, so reject it here instead of failing in the database.
Name = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=100, pattern=r"^[^\x00]+$"),
]
Note = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=2000, pattern=r"^[^\x00]*$")
]


class PatchModel(BaseModel):
    """A partial update. Omitted fields stay as they are; only `nullable` fields accept null."""

    model_config = ConfigDict(extra="forbid")
    nullable: ClassVar[frozenset[str]] = frozenset()

    @model_validator(mode="after")
    def reject_null(self) -> Self:
        for name in self.model_fields_set - self.nullable:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self
