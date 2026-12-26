import json
import unittest
from unittest.mock import patch

import glossary_review as pilot


def claim(value, rank="normal"):
    return {"mainsnak": {"datavalue": {"value": value}}, "rank": rank}


class ReviewTest(unittest.TestCase):
    def test_collection_checks_the_movie_and_drops_deprecated_links(self):
        def fetch(ids, props, batch):
            if props == "claims":
                return {"Q1": {"claims": {
                    "P4947": [claim("42")],
                    "P1476": [claim({"language": "en", "text": "Test"})],
                    "P674": [claim({"id": "Q2"}), claim({"id": "Q3"}, "deprecated")],
                }}}
            self.assertEqual(ids, ["Q2"])
            return {"Q2": {"lastrevid": 23, "labels": {
                "mul": {"value": "Snow White"}, "cs": {"value": "Sněhurka"},
            }}}

        with patch.object(pilot, "CATALOG", {"Series": [("Q1", 42, 2001)]}):
            candidate, = pilot.collect(fetch)[0]["candidates"]
            self.assertEqual(candidate["target"], "Sněhurka")
            self.assertEqual(candidate["revision"], 23)
            self.assertFalse(candidate["approved"])
        with patch.object(pilot, "CATALOG", {"Series": [("Q1", 43, 2001)]}):
            with self.assertRaises(ValueError):
                pilot.collect(fetch)

    def test_other_language_directions_reach_collection_and_model_review(self):
        film = {"Q1": {"claims": {
            "P4947": [claim("42")],
            "P1476": [claim({"language": "en", "text": "Test"})],
            "P674": [claim({"id": "Q2"})],
        }}}
        labels = {"Q2": {"lastrevid": 23, "labels": {
            "en": {"value": "Snow White"}, "cs": {"value": "Sněhurka"},
            "de": {"value": "Schneewittchen"}, "fr": {"value": "Blanche Neige"},
        }}}
        with patch.object(pilot, "CATALOG", {"Series": [("Q1", 42, 2001)]}):
            with patch.object(pilot, "entities", side_effect=[film, labels]) as fetch:
                group, = pilot.collect(source_lang="de", target_lang="fr")
                self.assertEqual(fetch.call_args.kwargs["languages"], "de|mul|fr")
        self.assertEqual((group["from"], group["to"]), ("de", "fr"))
        candidate, = group["candidates"]
        self.assertEqual((candidate["source"], candidate["target"]), ("Schneewittchen", "Blanche Neige"))
        response = {"message": {"content": json.dumps({"keep": [0], "extra": []})}}
        with patch.object(pilot, "call", side_effect=[{}, response]) as call:
            pilot.suggest([group])
            system = call.call_args.args[1]["messages"][0]["content"]
            self.assertIn("de for the source and fr for the translation", system)
        self.assertFalse(candidate["approved"])

    def test_votes_never_approve_or_add_entries(self):
        candidate = dict(source="Doc", target="Prófa", approved=False)
        group = dict(name="Test", candidates=[candidate])
        result = dict(keep=[0], extra=[{"source": "Other", "target": "Jiný"}])
        response = {"message": {"content": json.dumps(result)}}
        with patch.object(pilot, "call", side_effect=[{}, response]):
            pilot.suggest([group])
        self.assertEqual(len(group["candidates"]), 1)
        self.assertTrue(candidate["suggested"])
        self.assertFalse(candidate["approved"])
        self.assertEqual(group["modelReview"]["extra"], result["extra"])

    def test_vote_indices_are_local_to_each_batch(self):
        rows = [dict(source=str(i), target="Test") for i in range(49)]
        vote = dict(keep=[0], extra=[], seconds=1)
        with patch.object(pilot, "call", return_value={}):
            with patch.object(pilot, "curate", return_value=vote):
                pilot.suggest([dict(name="Example", candidates=rows)])
        self.assertEqual([i for i, row in enumerate(rows) if row["suggested"]], [0, 48])

    def test_bad_indices_and_remote_models_are_rejected(self):
        for index in (-1, 1, True):
            answer = json.dumps(dict(keep=[index], extra=[]))
            with patch.object(pilot, "call", return_value={"message": {"content": answer}}):
                with self.assertRaises(ValueError):
                    pilot.curate("Example", [("Doc", "Prófa")])
        with patch.object(pilot, "call", return_value={"remote_host": "example"}) as call:
            with self.assertRaises(ValueError):
                pilot.suggest([])
            call.assert_called_once_with("show", {"model": pilot.MODEL})
