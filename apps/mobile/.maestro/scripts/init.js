// Screenshot file names start with where they were captured (PLAYBOOK H1): CI passes SHOT_PREFIX=ci; a local
// run on a fresh stack is local-fresh.
output.shot = typeof SHOT_PREFIX === "undefined" ? "local-fresh" : SHOT_PREFIX;
