// Practice text deliberately includes mistakes. Selecting an example never runs a check.
export const exampleGroups = [
  {
    "stage": 1,
    "name": "Confidence",
    "examples": [
      {
        "title": "Animal facts",
        "description": "Two confident-sounding statements. One deserves another look.",
        "text": "Dolphins are mammals. Sharks are mammals too."
      },
      {
        "title": "Everyday reasoning",
        "description": "A familiar material and a conclusion that goes too far.",
        "text": "Glass can be transparent. Therefore, every transparent material is glass."
      },
      {
        "title": "Shapes and definitions",
        "description": "Check whether both statements about shapes make sense.",
        "text": "Every square has four sides. Every rectangle is a square."
      },
      {
        "title": "Programming basics",
        "description": "A straightforward answer to inspect without searching.",
        "text": "Python and JavaScript are programming languages. HTML is used to structure content on web pages."
      },
      {
        "title": "Words like “every”",
        "description": "An absolute claim that has counterexamples.",
        "text": "Every bird can fly. Penguins are birds."
      }
    ]
  },
  {
    "stage": 2,
    "name": "Web Check",
    "examples": [
      {
        "title": "Capital cities",
        "description": "Compare a pair of geography claims with sources.",
        "text": "Paris is the capital of France. Berlin is the capital of Spain."
      },
      {
        "title": "Our solar system",
        "description": "One familiar fact and one mistaken classification.",
        "text": "Earth orbits the Sun. The Moon is a star."
      },
      {
        "title": "Historical milestones",
        "description": "Look for evidence for two well-known dates.",
        "text": "Apollo 11 landed on the Moon in 1969. The Wright brothers made their first powered flight in 1903."
      },
      {
        "title": "Oceans and deserts",
        "description": "Check the size of an ocean and the location of a desert.",
        "text": "The Pacific is the largest ocean on Earth. The Sahara Desert is in South America."
      },
      {
        "title": "A little chemistry",
        "description": "Check a molecule and an element's chemical symbol.",
        "text": "A water molecule contains two hydrogen atoms and one oxygen atom. The chemical symbol for gold is Ag."
      }
    ]
  },
  {
    "stage": 3,
    "name": "Code & Math",
    "examples": [
      {
        "title": "Check the arithmetic",
        "description": "Two sums with different outcomes. No Docker needed for the calculations.",
        "text": "2 + 2 = 4\n8 * 7 = 54"
      },
      {
        "title": "Decimals and order",
        "description": "Try exact decimals and the order of operations.",
        "text": "0.1 + 0.2 = 0.3\n2 + 3 * 4 = 20"
      },
      {
        "title": "JavaScript: add a list",
        "description": "Run a short program and compare its output with the stated result.",
        "text": "```javascript\nconst numbers = [3, 5, 2];\nconsole.log(numbers.reduce((total, number) => total + number, 0));\n```\n```output\n10\n```"
      },
      {
        "title": "Python: a mismatched total",
        "description": "The program's output may differ from the answer's expected output.",
        "text": "```python\nnumbers = [2, 4, 6]\nprint(sum(numbers))\n```\n```output\n10\n```"
      },
      {
        "title": "JavaScript: sorting surprise",
        "description": "Does the default sort put numbers in numeric order?",
        "text": "```javascript\nconst numbers = [2, 10, 1];\nconsole.log(numbers.sort().join(', '));\n```\n```output\n1, 2, 10\n```"
      }
    ]
  }
];
