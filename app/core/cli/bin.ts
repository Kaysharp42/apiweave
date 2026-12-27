import "./bin_node_version"
import { runCli } from "./cli"
import { runAsProcess } from "./main"

// Entry point of dist/cli/apiweave.cjs.
runAsProcess("apiweave", runCli)
