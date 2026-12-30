import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  appendGitignoreEntries,
  requiredEnvVariablesForSigning,
} from '../src/commands/init.js'

describe('requiredEnvVariablesForSigning', () => {
  test('browser mode omits ACURAST_MNEMONIC', () => {
    const vars = requiredEnvVariablesForSigning('browser')
    expect(vars).not.toContain('ACURAST_MNEMONIC')
    expect(vars).toContain('ACURAST_IPFS_URL')
  })

  test('mnemonic mode includes ACURAST_MNEMONIC first', () => {
    const vars = requiredEnvVariablesForSigning('mnemonic')
    expect(vars[0]).toBe('ACURAST_MNEMONIC')
  })
})

describe('appendGitignoreEntries', () => {
  const originalCwd = process.cwd()
  let dir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acurast-init-'))
    process.chdir(dir)
  })

  afterEach(() => {
    process.chdir(originalCwd)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const envEntries = () =>
    fs
      .readFileSync('.gitignore', 'utf-8')
      .split('\n')
      .filter((line) => line === '.env').length

  test.each(['node_modules\n', '.env*.local\n', '.env.local\n.env.production\n'])(
    'adds .env when it is not ignored yet: %j',
    (content) => {
      fs.writeFileSync('.gitignore', content)
      appendGitignoreEntries()
      expect(envEntries()).toBe(1)
    }
  )

  test.each(['.env', '/.env', '.env*', '.env  '])(
    'does not add .env when it is ignored already: %j',
    (line) => {
      const content = `${line}\n.acurast\n`
      fs.writeFileSync('.gitignore', content)
      appendGitignoreEntries()
      expect(fs.readFileSync('.gitignore', 'utf-8')).toBe(content)
    }
  )

  test('makes git ignore .env', () => {
    execFileSync('git', ['init', '--quiet'])
    fs.writeFileSync('.gitignore', '.env*.local\n')
    fs.writeFileSync('.env', 'ACURAST_MNEMONIC=test\n')
    appendGitignoreEntries()
    expect(execFileSync('git', ['check-ignore', '.env'], { encoding: 'utf-8' }).trim()).toBe('.env')
  })
})
