import { describe, expect, it } from "vitest"
import { hideNamedValues } from "../hide_named_values"

const H = "<SECRET>"
const hide = (text: string): string => hideNamedValues(text, { mark: H })

describe("hideNamedValues", () => {
  it.each([
    ["JSON", '{"user":"ada", "password" : "a \\"b\\" c","n":1}', `{"user":"ada", "password" : "${H}","n":1}`],
    ["every word of the list", '{"passwd":"a","pwd":"b","passphrase":"c","newToken":"d","client_secret":"e","apiKey":"f","privateKey":"g","sessionId":"h","X-Signature":"i"}',
      `{"passwd":"${H}","pwd":"${H}","passphrase":"${H}","newToken":"${H}","client_secret":"${H}","apiKey":"${H}","privateKey":"${H}","sessionId":"${H}","X-Signature":"${H}"}`],
    ["numbers", '{"password": 1234,"otp":-5}', `{"password": "${H}","otp":"${H}"}`],
    ["an object or a list, whole", '{"secret":{"v":"a}"},"tokens":["b","c"],"k":1}', `{"secret":"${H}","tokens":"${H}","k":1}`],
    ["a cut JSON text", '{"a":1,"password":"abc', `{"a":1,"password":"${H}`],
    ["a cut object", '{"token":{"v":"abc', `{"token":"${H}"`],
    ["NDJSON", '{"password":"a"}\n{"password":"b"}', `{"password":"${H}"}\n{"password":"${H}"}`],
    ["JSON in a string", '{"payload":"{\\"password\\":\\"a\\\\\\"b\\",\\"pin\\":1}","x":"y"}', `{"payload":"{\\"password\\":\\"${H}\\",\\"pin\\":\\"${H}\\"}","x":"y"}`],
    ["a number in JSON in a string", '{"p":"{\\"token\\":77}"}', `{"p":"{\\"token\\":\\"${H}\\"}"}`],
    ["a form", "grant_type=password&password=a b&x=1&pass%77ord=c&a*b=2&user%5Bpwd%5D=d", `grant_type=password&password=${H}&x=1&pass%77ord=${H}&a*b=2&user%5Bpwd%5D=${H}`],
    ["JSON in an encoded form field", "data=%7B%22user%22%3A%22ada%22%2C%22password%22%3A%22a+b%22%7D&x=1", `data=%7B%22user%22%3A%22ada%22%2C%22password%22%3A%22${H}%22%7D&x=1`],
    ["multipart text", '--b\r\nContent-Disposition: form-data; name="password"\r\n\r\nabc\r\n--b\r\nContent-Disposition: form-data; name="note"\r\n\r\nkept\r\n--b--',
      `--b\r\nContent-Disposition: form-data; name="password"\r\n\r\n${H}\r\n--b\r\nContent-Disposition: form-data; name="note"\r\n\r\nkept\r\n--b--`],
    ["XML and SOAP", '<soap:Body><wsse:Password Type="x#PasswordText">abc</wsse:Password><user token="t" id="7"/><apiKey><![CDATA[a<b]]></apiKey></soap:Body>',
      `<soap:Body><wsse:Password Type="x#PasswordText">${H}</wsse:Password><user token="${H}" id="7"/><apiKey>${H}</apiKey></soap:Body>`],
    ["cut XML", "<a><password>abc", `<a><password>${H}`],
    ["a GraphQL literal", 'mutation($password: String!) { token: login(password: "a", pin: 2, secret: 3, block: """x""", pwd: """y"z""") }',
      `mutation($password: String!) { token: login(password: "${H}", pin: ${H}, secret: ${H}, block: """x""", pwd: """${H}""") }`],
    ["GraphQL in JSON", '{"query":"{ login(password: \\"a\\") }","variables":{"password":"b"}}', `{"query":"{ login(password: \\"${H}\\") }","variables":{"password":"${H}"}}`],
  ])("hides the values in %s and nothing else", (_format, text, hidden) => {
    expect(hide(text)).toBe(hidden)
  })

  it.each([
    '{"password":"","token":null,"secret":true,"pwd":false,"apiKey":{},"tokens":[]}',
    '{"password":"{{env.PASSWORD}}","token":{{variables.token}}}',
    "password=&token={{env.T}}&secret=null",
    "<password></password><token/><pwd>{{env.P}}</pwd>",
    '{"label":"Password:","hint":"Your password: ","fields":["password"],"user":"ada"}',
    "if (token == other) { use(\"<token\") }",
    "dG9rZW4==",
  ])("leaves %s as it is", (text) => {
    expect(hide(text)).toBe(text)
  })

  const counts = [
    ["JSON", '{"max_tokens":50,"total_tokens" : 9,"prompt_tokens":1,"tokens":2,"token_count":3,"maxCompletionTokens":4}'],
    ["a form", "max_tokens=50&tokenCount=3&total_tokens=-1"],
    ["JSON in a string and in a form field", '{"p":"{\\"max_tokens\\":50}"}&data=%7B%22max_tokens%22%3A50%7D'],
    ["GraphQL and XML", "{ ask(maxTokens: 50) } <max_tokens>50</max_tokens>"],
  ]
  it.each(counts)("shows a number of tokens in %s", (_format, text) => {
    expect(hide(text)).toBe(text)
  })

  it.each([
    ["a string under a counting name", '{"max_tokens":"50","tokens":["a"],"token_count":"abc"}', `{"max_tokens":"${H}","tokens":"${H}","token_count":"${H}"}`],
    ["a text in a form", "tokens=abc&max_tokens=5x", `tokens=${H}&max_tokens=${H}`],
    ["a number under any other name", '{"token":1,"otp":123456,"token_id":7,"tokens_secret":8}', `{"token":"${H}","otp":"${H}","token_id":"${H}","tokens_secret":"${H}"}`],
  ])("still hides %s", (_case, text, hidden) => {
    expect(hide(text)).toBe(hidden)
  })

  it("still hides what follows an unclosed tag", () => {
    expect(hide('{"a":"<token","password":"abc"}')).toBe(`{"a":"<token","password":"${H}"}`)
  })

  it("reads a text once, however it is built", { timeout: 60_000 }, () => {
    const adversaries = ["token:", "<password ", "<sid ", "<token", "a=", "password=", "a=%7B", '"token":{', "token: \\", 'name="token', "<a:password>"]
    for (const piece of adversaries) {
      const text = piece.repeat(Math.ceil((2 * 1024 * 1024) / piece.length))
      const started = performance.now()
      hide(text)
      // Once through takes under a second. Reading on from each of 200,000 pieces would take minutes.
      expect(performance.now() - started, piece).toBeLessThan(10_000)
    }
  })
})
