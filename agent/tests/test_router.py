"""The situation router suggests the quickest useful checks for the problem at hand, and nothing when stopped."""

from repairmind import router
from repairmind.session import RepairSession


def tools(state, **kw):
    return [c.tool for c in router.plan(state, **kw)]


def fan(*symptoms, confirmed=True):
    s = RepairSession(session_id="r")
    s.identify_device("desk fan", "Honeywell", "HT-900" if confirmed else "", confirmed, "label" if confirmed else "")
    for x in symptoms:
        s.record_symptom(x)
    return s


def test_a_noise_means_listen():
    assert "listen_to_device" in tools(fan("loud grinding noise at high speed"))


def test_an_unconfirmed_model_means_read_the_label():
    assert tools(fan("wobbles", confirmed=False))[0] == "read_label"


def test_an_error_code_goes_to_the_manual_when_there_is_one():
    s = fan("shows E21 and stops")
    assert "search_manual" in tools(s, has_manual=True)
    assert "find_repair_guide" in tools(s)


def test_visible_damage_uses_the_detector_when_the_product_has_one():
    t = tools(fan("the blade is cracked"), has_detector=True, limit=5)
    assert "look_closer" in t and "run_defect_detector" in t


def test_no_power_starts_with_the_cheapest_safe_test():
    assert "record_test" in tools(fan("won't turn on"), limit=5)


def test_known_fixes_come_first_when_they_exist():
    assert tools(fan("wobbles"), has_known_fixes=True)[0] == "check_known_fixes"


def test_a_check_already_done_is_not_suggested_again():
    s = fan("rattling noise")
    s._record("listen")
    assert "listen_to_device" not in tools(s)


def test_nothing_is_suggested_during_a_hazard_stop_or_for_red_jobs():
    s = fan("grinding noise")
    s.hazard("smoke")
    assert tools(s) == []
    m = RepairSession(session_id="m")
    m.identify_device("microwave oven", "LG", "MS2042", True, "label")
    assert tools(m) == []


def test_the_note_is_empty_when_there_is_nothing_to_say():
    assert router.for_model([]) == ""
