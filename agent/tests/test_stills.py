"""Full-resolution photos on demand, with a fallback to the video frame."""

import asyncio
import base64
import io

from PIL import Image

from repairmind import stills


def jpeg(w=4000, h=3000) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (120, 130, 140)).save(buf, "JPEG")
    return buf.getvalue()


def test_names_carry_the_request_id():
    assert stills.photo_id_from_name("photo-12.jpg") == 12
    assert stills.photo_id_from_name("../photo-12.jpg") is None
    assert stills.photo_id_from_name("x.png") is None


def test_big_photos_are_shrunk_to_a_useful_size():
    out = Image.open(io.BytesIO(base64.b64decode(stills.normalise(jpeg()))))
    assert max(out.size) == stills.MAX_SIDE
    assert stills.normalise(b"not an image") is None


def test_a_photo_that_arrives_in_time_is_used():
    s = stills.StillPhotos()
    sent = []

    async def publish(topic, payload):
        sent.append((topic, payload))
        asyncio.get_running_loop().call_later(0.05, s.deliver, payload["id"], jpeg(1600, 1200))

    photo = asyncio.run(s.request(publish, "label", wait=1))
    assert photo and sent[0][0] == stills.TOPIC_REQUEST and sent[0][1]["purpose"] == "label"


def test_no_photo_in_time_means_fall_back():
    s = stills.StillPhotos()

    async def publish(topic, payload):
        return None

    assert asyncio.run(s.request(publish, "label", wait=0.05)) is None
    assert not s.deliver(1, jpeg())  # a late photo is dropped, not kept around
