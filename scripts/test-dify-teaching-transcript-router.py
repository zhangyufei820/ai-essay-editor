import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch


def load(filename):
    source = Path(__file__).with_name(filename)
    spec = importlib.util.spec_from_file_location(source.stem, source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


router = load("dify-teaching-transcript-router.py")
repair = load("repair-dify-teaching-transcript-router.py")


def node(node_id, kind, **data):
    return {"id": node_id, "position": {"x": 100, "y": 100}, "data": {"type": kind, **data}}


def edge(source, handle, target):
    return {"source": source, "target": target, "sourceHandle": handle, "targetHandle": "target", "data": {}}


def graph():
    return {
        "nodes": [
            node(repair.FILE_BRANCH, "if-else", cases=[{"case_id": "true", "conditions": [{
                "variable_selector": ["sys", "files"], "comparison_operator": "not empty",
            }]}]),
            node(repair.CLASSIFIER, "question-classifier"),
            node(repair.EXTRACTOR, "document-extractor", variable_selector=["sys", "files"]),
            node(repair.QUICK_REPLY, "llm"),
        ],
        "edges": [
            edge(repair.FILE_BRANCH, "true", repair.EXTRACTOR),
            edge(repair.FILE_BRANCH, "false", repair.CLASSIFIER),
            edge(repair.CLASSIFIER, "1", repair.EXTRACTOR),
            edge(repair.CLASSIFIER, "2", repair.QUICK_REPLY),
        ],
    }


class TranscriptRoutingTests(unittest.TestCase):
    def test_long_plain_transcript_does_not_go_through_the_llm_classifier(self):
        sample = '教师问：“你的判断依据是什么？”\n学生答：“我比较了两个数据。”\n' * 190
        self.assertEqual(router.main(sample), {"route": "report"})

    def test_transcript_headers_and_explicit_report_requests_use_the_report_path(self):
        for sample in (
            "请参考附件。\n【课堂录音转写】\n课堂教师提问和学生交流。",
            "【录音转写】\n师：请先阅读题目。\n生：我们有一个想法。",
            "以下是课堂音频转写，请将其作为教学评估与反馈的材料。\n\n【课堂.m4a】\n一段简短的文本。",
            "课堂逐字稿：师生问答。",
            "请为这堂课生成课堂评价报告。",
            "请对这节课进行课堂诊断。",
        ):
            with self.subTest(sample=sample):
                self.assertEqual(router.main(sample), {"route": "report"})

    def test_short_followups_and_greetings_keep_existing_intent_routing(self):
        for sample in ("你好！", "谢谢", "怎样理解上次报告的第三条？", "什么是课堂诊断？", ""):
            with self.subTest(sample=sample):
                self.assertEqual(router.main(sample), {"route": "classify"})


class GraphRepairTests(unittest.TestCase):
    def test_patches_text_only_path_and_preserves_document_and_classifier_edges(self):
        original = graph()
        patched = repair.patch_graph(original, "sample code")
        nodes = {entry["id"]: entry["data"] for entry in patched["nodes"]}
        self.assertEqual(nodes[repair.ROUTER]["variables"][0]["value_selector"], ["sys", "query"])
        condition = nodes[repair.ROUTE_BRANCH]["cases"][0]["conditions"][0]
        self.assertEqual(condition["variable_selector"], [repair.ROUTER, "route"])
        self.assertEqual(condition["value"], "report")
        edges = {(entry["source"], entry["sourceHandle"], entry["target"]) for entry in patched["edges"]}
        self.assertEqual(edges, {
            (repair.FILE_BRANCH, "true", repair.EXTRACTOR),
            (repair.FILE_BRANCH, "false", repair.ROUTER),
            (repair.ROUTER, "source", repair.ROUTE_BRANCH),
            (repair.ROUTE_BRANCH, "true", repair.EXTRACTOR),
            (repair.ROUTE_BRANCH, "false", repair.CLASSIFIER),
            (repair.CLASSIFIER, "1", repair.EXTRACTOR),
            (repair.CLASSIFIER, "2", repair.QUICK_REPLY),
        })
        self.assertEqual(repair.patch_graph(patched, "sample code"), patched)
        self.assertEqual(len(original["nodes"]), 4)

    def test_refuses_surprising_file_branch_or_extra_edges(self):
        original = graph()
        original["nodes"][0]["data"]["cases"][0]["conditions"][0]["variable_selector"] = ["other", "files"]
        with self.assertRaises(RuntimeError):
            repair.patch_graph(original, "sample code")

        patched = repair.patch_graph(graph(), "sample code")
        patched["edges"].append(edge(repair.ROUTE_BRANCH, "true", repair.QUICK_REPLY))
        with self.assertRaises(RuntimeError):
            repair.patch_graph(patched, "sample code")

    def test_compares_and_backs_up_both_graphs_in_one_transaction(self):
        targets = [{"id": "published-guid", "published": True}, {"id": "draft-guid", "draft": True}]
        with patch.object(repair, "query") as query:
            label = repair.apply_repair("test-host", targets, [
                ("published-guid", "published-previous", "published-updated"),
                ("draft-guid", "draft-previous", "draft-updated"),
            ])
        host, sql = query.call_args.args
        self.assertEqual(host, "test-host")
        self.assertTrue(sql.strip().startswith("BEGIN;"))
        self.assertTrue(sql.strip().endswith("COMMIT;"))
        self.assertEqual(sql.count("SELECT md5(graph) INTO current_digest"), 2)
        self.assertEqual(sql.count(f"SELECT '{label}'"), 2)
        self.assertLess(sql.index("INSERT INTO codex_dify_workflow_graph_backups"), sql.index("UPDATE workflows SET graph"))


if __name__ == "__main__":
    unittest.main()
