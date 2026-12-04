#!/usr/bin/env python3
"""Route teaching transcripts around Dify's fragile LLM question classifier."""

import argparse
import base64
import hashlib
import json
import subprocess
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path


APP_ID = "3e96cdce-4252-4c4b-9b36-2aa864d8180b"
APP_NAME = "教学评智能助手-Pro"
FILE_BRANCH = "1766744695064"
CLASSIFIER = "1766743035730"
EXTRACTOR = "1766732679285"
QUICK_REPLY = "1766744152942"
ROUTER = "1784510000000"
ROUTE_BRANCH = "1784510000001"
SOURCE = Path(__file__).with_name("dify-teaching-transcript-router.py")


def query(server, sql):
    docker = [
        "docker", "exec", "-i", "docker-db_postgres-1", "psql",
        "-U", "shenxiang", "-d", "shenxiang", "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
    ]
    command = docker if server == "local" else [
        "ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8",
        "-o", "StrictHostKeyChecking=yes", server, *docker,
    ]
    result = subprocess.run(command, input=sql, capture_output=True, text=True, timeout=35)
    if result.returncode:
        raise RuntimeError("Dify SQL operation failed; successful transaction not confirmed")
    return result.stdout.strip()


def one(items, **fields):
    matches = [item for item in items if all(item.get(key) == value for key, value in fields.items())]
    if len(matches) != 1:
        raise RuntimeError(f"Expected one graph entry for {fields}")
    return matches[0]


def patch_graph(graph, code):
    result = deepcopy(graph)
    nodes, edges = result["nodes"], result["edges"]
    for node_id, node_type in (
        (FILE_BRANCH, "if-else"), (CLASSIFIER, "question-classifier"),
        (EXTRACTOR, "document-extractor"), (QUICK_REPLY, "llm"),
    ):
        if one(nodes, id=node_id)["data"]["type"] != node_type:
            raise RuntimeError(f"Unexpected node type {node_id}")

    file_branch = one(nodes, id=FILE_BRANCH)
    file_condition = one(file_branch["data"]["cases"], case_id="true")["conditions"]
    if len(file_condition) != 1 or any(file_condition[0].get(k) != v for k, v in {
        "comparison_operator": "not empty", "variable_selector": ["sys", "files"],
    }.items()) or one(nodes, id=EXTRACTOR)["data"].get("variable_selector") != ["sys", "files"]:
        raise RuntimeError("Unexpected teaching file branch or document extractor")

    outgoing = [edge for edge in edges if edge.get("source") == FILE_BRANCH]
    if len(outgoing) != 2:
        raise RuntimeError("Unexpected outgoing file-branch edges")
    one(outgoing, sourceHandle="true", target=EXTRACTOR, targetHandle="target")
    one(edges, source=CLASSIFIER, sourceHandle="1", target=EXTRACTOR, targetHandle="target")
    one(edges, source=CLASSIFIER, sourceHandle="2", target=QUICK_REPLY, targetHandle="target")

    router_data = {
        "type": "code",
        "title": "课堂逐字稿识别",
        "selected": False,
        "code_language": "python3",
        "code": code,
        "variables": [{"variable": "query", "value_type": "string", "value_selector": ["sys", "query"]}],
        "outputs": {"route": {"type": "string", "children": None}},
    }
    branch_data = {
        "type": "if-else",
        "title": "是否直接生成课堂评估报告",
        "selected": False,
        "cases": [{
            "id": "true", "case_id": "true", "logical_operator": "and",
            "conditions": [{
                "id": "794f74eb-a690-4cf2-bf18-1abf4c4a8a92",
                "varType": "string", "variable_selector": [ROUTER, "route"],
                "comparison_operator": "is", "value": "report",
            }],
        }],
    }

    new_nodes = [node for node in nodes if node.get("id") in {ROUTER, ROUTE_BRANCH}]
    if new_nodes:
        if one(new_nodes, id=ROUTER)["data"] != router_data or one(new_nodes, id=ROUTE_BRANCH)["data"] != branch_data:
            raise RuntimeError("Unexpected existing teaching transcript router")
        one(outgoing, sourceHandle="false", target=ROUTER, targetHandle="target")
        one(edges, source=ROUTER, sourceHandle="source", target=ROUTE_BRANCH, targetHandle="target")
        one(edges, source=ROUTE_BRANCH, sourceHandle="true", target=EXTRACTOR, targetHandle="target")
        one(edges, source=ROUTE_BRANCH, sourceHandle="false", target=CLASSIFIER, targetHandle="target")
        if sum(edge.get("source") in {ROUTER, ROUTE_BRANCH} for edge in edges) != 3:
            raise RuntimeError("Unexpected outgoing transcript-routing edges")
        return result

    original = one(outgoing, sourceHandle="false", target=CLASSIFIER, targetHandle="target")
    for node_id, data, offset in ((ROUTER, router_data, 260), (ROUTE_BRANCH, branch_data, 540)):
        new_node = deepcopy(file_branch)
        position = {"x": file_branch["position"]["x"] + offset, "y": file_branch["position"]["y"] + 250}
        new_node.update(id=node_id, data=data, position=position, positionAbsolute=position.copy(), selected=False)
        nodes.append(new_node)

    edges.remove(original)
    for source, handle, source_type, target, target_type in (
        (FILE_BRANCH, "false", "if-else", ROUTER, "code"),
        (ROUTER, "source", "code", ROUTE_BRANCH, "if-else"),
        (ROUTE_BRANCH, "true", "if-else", EXTRACTOR, "document-extractor"),
        (ROUTE_BRANCH, "false", "if-else", CLASSIFIER, "question-classifier"),
    ):
        edge = deepcopy(original)
        edge.update(id=f"{source}-{handle}-{target}-target", source=source, sourceHandle=handle, target=target)
        edge["data"].update(sourceType=source_type, targetType=target_type)
        edges.append(edge)
    return result


def read_targets(server):
    rows = query(server, f"""
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SELECT json_build_object('id', w.id, 'published', w.id = a.workflow_id, 'draft', w.version = 'draft', 'graph', w.graph)
FROM apps a JOIN workflows w ON a.id = w.app_id
WHERE a.id = '{APP_ID}'::uuid AND a.name = '{APP_NAME}' AND a.mode = 'advanced-chat'
  AND (w.id = a.workflow_id OR w.version = 'draft') AND w.type = 'chat';
ROLLBACK;
""").splitlines()
    targets = [json.loads(row) for row in rows]
    if len(targets) != 2:
        raise RuntimeError("Expected exactly the teaching app's published and draft workflows")
    one(targets, published=True, draft=False)
    one(targets, published=False, draft=True)
    return targets


def apply_repair(server, targets, updates):
    label = "codex-teaching-transcript-router-" + datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")
    published = one(targets, published=True)["id"]
    draft = one(targets, draft=True)["id"]
    statements = [f"""
BEGIN;
SET LOCAL statement_timeout = '12s';
DO $$ BEGIN
  PERFORM 1 FROM apps WHERE id = '{APP_ID}'::uuid AND workflow_id = '{published}'::uuid
    AND name = '{APP_NAME}' AND mode = 'advanced-chat' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Published teaching workflow changed'; END IF;
  PERFORM 1 FROM workflows WHERE id = '{draft}'::uuid AND app_id = '{APP_ID}'::uuid
    AND version = 'draft' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft teaching workflow changed'; END IF;
END $$;
"""]
    for workflow_id, before, after in updates:
        digest = hashlib.md5(before.encode()).hexdigest()
        encoded = base64.b64encode(after.encode()).decode()
        statements.append(f"""
DO $$ DECLARE current_digest TEXT; BEGIN
  SELECT md5(graph) INTO current_digest FROM workflows
  WHERE id = '{workflow_id}'::uuid AND app_id = '{APP_ID}'::uuid FOR UPDATE;
  IF current_digest IS DISTINCT FROM '{digest}' THEN
    RAISE EXCEPTION 'Teaching workflow changed during repair';
  END IF;
END $$;
INSERT INTO codex_dify_workflow_graph_backups (backup_label, workflow_id, app_id, app_name, graph)
SELECT '{label}', id, app_id, '{APP_NAME}', graph FROM workflows WHERE id = '{workflow_id}'::uuid;
UPDATE workflows SET graph = convert_from(decode('{encoded}', 'base64'), 'UTF8'), updated_at = now()
WHERE id = '{workflow_id}'::uuid AND app_id = '{APP_ID}'::uuid;
""")
    query(server, "\n".join([*statements, "COMMIT;"]))
    return label


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", default="root@43.154.111.156")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    source = SOURCE.read_text(encoding="utf-8")
    targets = read_targets(args.server)
    updates = []
    for target in targets:
        original = json.loads(target["graph"])
        patched = patch_graph(original, source)
        if original != patched:
            updates.append((target["id"], target["graph"], json.dumps(patched, ensure_ascii=False)))
    summary = {"mode": "apply" if args.apply else "dry-run", "app": APP_NAME, "planned_updates": len(updates)}
    if args.apply and updates:
        summary["backup_label"] = apply_repair(args.server, targets, updates)
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
