import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const solc = require('solc');

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');
const contractsDir = path.join(rootDir, 'contracts');
const artifactsDir = path.join(rootDir, 'artifacts');

function resolveImport(importPath) {
  const candidates = [
    path.join(contractsDir, importPath),
    path.join(rootDir, 'node_modules', importPath),
    path.resolve(rootDir, '..', 'node_modules', importPath),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { contents: fs.readFileSync(candidate, 'utf8') };
    }
  }
  return { error: `Import not found: ${importPath}` };
}

export function compileContracts() {
  const sources = {};
  for (const file of fs.readdirSync(contractsDir)) {
    if (file.endsWith('.sol')) {
      sources[file] = {
        content: fs.readFileSync(path.join(contractsDir, file), 'utf8'),
      };
    }
  }

  const input = {
    language: 'Solidity',
    sources,
    settings: {
      optimizer: { enabled: true, runs: 200 },
      outputSelection: {
        '*': {
          '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'],
        },
      },
    },
  };

  const output = JSON.parse(solc.compile(JSON.stringify(input), { import: resolveImport }));
  const errors = (output.errors || []).filter((e) => e.severity === 'error');
  if (errors.length > 0) {
    throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  }

  fs.mkdirSync(artifactsDir, { recursive: true });
  const result = {};
  for (const [fileName, fileContracts] of Object.entries(output.contracts || {})) {
    for (const [contractName, artifact] of Object.entries(fileContracts)) {
      const cleanArtifact = {
        contractName,
        sourceName: fileName,
        abi: artifact.abi,
        bytecode: `0x${artifact.evm.bytecode.object}`,
        deployedBytecode: `0x${artifact.evm.deployedBytecode.object}`,
      };
      fs.writeFileSync(
        path.join(artifactsDir, `${contractName}.json`),
        JSON.stringify(cleanArtifact, null, 2)
      );
      result[contractName] = cleanArtifact;
    }
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const compiled = compileContracts();
  console.log('Compiled contracts:', Object.keys(compiled).join(', '));
}
