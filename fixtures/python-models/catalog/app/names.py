"""What decides the name of a field in JSON."""

from fastapi import APIRouter
from pydantic import AliasChoices, AliasPath, BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

router = APIRouter()


class Renamed(BaseModel):
    unit_price: int = Field(alias="unitPrice")


class RenamedIn(BaseModel):
    unit_price: int = Field(validation_alias="price")


class RenamedOut(BaseModel):
    unit_price: int = Field(serialization_alias="price")


class Private(BaseModel):
    sku: str
    supplier: str = Field(exclude=True)


class Camel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel)

    unit_price: int
    sold_out: bool


def first_letters(name: str) -> str:
    return name[:3]


class Cut(BaseModel):
    model_config = ConfigDict(alias_generator=first_letters)

    unit_price: int


class Either(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    unit_price: int = Field(alias="unitPrice")


class Several(BaseModel):
    unit_price: int = Field(validation_alias=AliasChoices("price", "cost"))


class Inside(BaseModel):
    sku: str
    unit_price: int = Field(validation_alias=AliasPath("prices", 0))


@router.post("/alias")
def alias(renamed: Renamed) -> Renamed: ...


@router.post("/validation")
def validation(renamed: RenamedIn) -> RenamedIn: ...


@router.post("/serialization")
def serialization(renamed: RenamedOut) -> RenamedOut: ...


@router.post("/excluded")
def excluded(private: Private) -> Private: ...


@router.post("/camel")
def camel(body: Camel) -> Camel: ...


@router.post("/computed")
def computed(cut: Cut) -> Cut: ...


@router.post("/either")
def either(body: Either) -> None: ...


@router.post("/several")
def several(body: Several) -> None: ...


@router.post("/inside")
def inside(body: Inside) -> None: ...


@router.get("/source", response_model_by_alias=False)
def source() -> Renamed: ...
