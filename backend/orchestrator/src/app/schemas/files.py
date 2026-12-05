from pydantic import BaseModel


class UploadResponse(BaseModel):
    key: str
    size: int
    content_type: str
