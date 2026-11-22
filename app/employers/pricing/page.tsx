const pricingPlans = [
  {
    title: "Standard Job Posting",
    price: "$149",
    description:
      "Advertise one school vacancy on our New Jersey-focused job board. Include position details and a direct link to your school's application process.",
    button: "Post a Job",
    link: "https://buy.stripe.com/cNi4gBeaWfT5cW16GC8IU0a",
  },
  {
    title: "Featured Job Visibility",
    price: "$79",
    description:
      "Give an eligible existing job listing greater visibility with a Featured badge and higher placement in job listings. Urgent postings retain priority.",
    button: "Feature an Existing Job",
    link: "https://buy.stripe.com/cNiaEZeaWdKXbRXe948IU0b",
  },
  {
    title: "Urgent Hiring Promotion",
    price: "$149",
    description:
      "Highlight an eligible existing vacancy with an Urgent Hiring badge and priority placement ahead of featured and standard listings.",
    button: "Promote an Existing Job",
    link: "https://buy.stripe.com/cNieVf6Iu7mze054yu8IU0c",
  },
  {
    title: "Social Media Promotion",
    price: "$79",
    description:
      "Includes one job-submission credit and records a social-promotion add-on; the site code does not implement or verify social-channel delivery.",
    button: "Add Promotion",
    link: "https://buy.stripe.com/14AaEZ6IugX94pv7KG8IU0d",
  },
  {
    title: "Monthly Unlimited Plan",
    price: "$499 / month",
    description:
      "Post as many jobs as you need during the first month after checkout. This plan does not include Featured or Urgent placement.",
    button: "Start Monthly Plan",
    link: "https://buy.stripe.com/dRmaEZ8QC7mz4pv8OK8IU0e",
    badge: "Most Popular",
  },
  {
    title: "District Unlimited Plan",
    price: "$3,999 / year",
    description:
      "Post as many jobs as you need during the first year after checkout. This plan does not include Featured or Urgent placement.",
    button: "Start Annual Plan",
    link: "https://buy.stripe.com/6oU14p7My5er1dj9SO8IU0f",
    badge: "Best Value",
  },
];

const visiblePricingPlans = pricingPlans.filter(
  (plan) =>
    plan.title !== "Social Media Promotion" &&
    plan.title !== "Monthly Unlimited Plan" &&
    plan.title !== "District Unlimited Plan"
);

export default function PricingPage() {
  return (
    <main className="min-h-screen bg-[#f8fafc] py-16 px-6">
      <div className="max-w-7xl mx-auto">

        {/* Header */}
        <div className="text-center mb-14">
          <p className="uppercase tracking-[0.3em] text-sm font-semibold text-orange-500 mb-4">
            NJ Education Recruitment
          </p>

          <h1 className="text-4xl md:text-5xl font-bold text-[#0f172a] mb-6">
            Reach New Jersey Educators. Promote Your School Vacancies.
          </h1>

          <p className="text-lg text-slate-600 max-w-3xl mx-auto leading-relaxed">
            Advertise teaching, administrative, and support staff openings on a job board dedicated to New Jersey education. Applicants apply directly through your school&apos;s preferred application process.
          </p>
        </div>

        {/* Pricing Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {visiblePricingPlans.map((plan) => (
            <div
  key={plan.title}
  className={`rounded-2xl border bg-white p-8 flex flex-col justify-between shadow-sm hover:shadow-md transition ${
    plan.badge
      ? "border-[#ffd7b0] ring-2 ring-[#fff3e8]"
      : "border-slate-200"
  }`}
>
              <div>

               {plan.badge && (
  <div
    className={`inline-block mb-4 text-sm font-semibold px-3 py-1 rounded-full ${
      plan.badge === "Best Value"
        ? "bg-green-100 text-green-700"
        : "bg-orange-100 text-orange-700"
    }`}
  >
    {plan.badge}
  </div>
)}

                <h2 className="text-2xl font-bold text-[#0f172a] mb-4">
                  {plan.title}
                </h2>

                <div className="text-5xl font-bold text-[#0f172a] mb-5">
                  {plan.price}
                </div>

                <p className="text-slate-600 leading-relaxed text-lg">
                  {plan.description}
                </p>
              </div>

              <a
                href={plan.link}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-8 inline-flex justify-center items-center rounded-xl bg-[#007c89] hover:bg-[#006b75] text-white font-semibold py-3 px-5 transition"
              >
                {plan.button}
              </a>
            </div>
          ))}
        </div>

        {/* FAQ Section */}
        <section className="mt-16" aria-labelledby="pricing-faq-heading">
          <h2
            id="pricing-faq-heading"
            className="text-3xl font-bold text-[#0f172a] text-center mb-8"
          >
            Frequently Asked Questions
          </h2>

          <div className="grid grid-cols-1 gap-4 max-w-4xl mx-auto">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <h3 className="text-lg font-bold text-[#0f172a]">
                Does NJSchoolCareers.com guarantee applicants or a hire?
              </h3>
              <p className="mt-3 text-slate-600 leading-relaxed">
                No. We provide recruitment advertising and visibility, but applicant responses and hiring outcomes are not guaranteed.
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <h3 className="text-lg font-bold text-[#0f172a]">
                Where do candidates submit applications?
              </h3>
              <p className="mt-3 text-slate-600 leading-relaxed">
                Applicants are directed to the employer&apos;s application website, applicant tracking system, or designated application email.
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <h3 className="text-lg font-bold text-[#0f172a]">
                Can our school pay using a purchase order?
              </h3>
              <p className="mt-3 text-slate-600 leading-relaxed">
                Yes. Email info@njschoolcareers.com to arrange purchase-order billing.
              </p>
            </div>
          </div>
        </section>

        {/* PO Section */}
        <div className="mt-16 bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
          <h3 className="text-2xl font-bold text-[#0f172a] mb-4">
            Purchase Orders Accepted
          </h3>

          <p className="text-slate-600 leading-relaxed">
            Public school districts and educational organizations may request
            invoices or purchase order billing arrangements by contacting us directly.
          </p>

          <div className="mt-4">
            <a
              href="mailto:info@njschoolcareers.com"
              className="text-orange-600 hover:text-orange-700 font-semibold"
            >
              info@njschoolcareers.com
            </a>
          </div>
        </div>

         {/* Advertising Section */}
        <div className="mt-8 rounded-2xl border border-blue-100 bg-blue-50 p-8 shadow-sm">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-blue-700">
         Advertising Opportunities
        </p>

        <h3 className="mt-3 text-2xl font-bold text-[#0f172a]">
        Want to reach New Jersey educators beyond job postings?
       </h3>

       <p className="mt-4 max-w-3xl text-slate-700 leading-relaxed">
         NJSchoolCareers also offers advertising opportunities for universities,
         certification programs, education vendors, staffing agencies, camps,
         and organizations that want to promote services to New Jersey educators
         and school professionals.
       </p>
        <a
         href="/advertise"
          className="mt-6 inline-flex rounded-xl bg-orange-500 px-6 py-3 font-semibold text-white transition hover:bg-orange-600"
         >
         Learn About Advertising
         </a>
        </div>

        {/* Disclaimer */}
        <div className="mt-12 text-sm text-slate-500 leading-relaxed">
        </div>

        {/* Contact */}
        <div className="mt-10 text-center">
          <h4 className="text-xl font-bold text-[#0f172a] mb-3">
            Questions?
          </h4>

          <p className="text-slate-600">
            Email:{" "}
            <a
              href="mailto:info@njschoolcareers.com"
              className="text-orange-600 hover:text-orange-700"
            >
              info@njschoolcareers.com
            </a>
          </p>

          <p className="text-slate-600 mt-1">(201) 746-5250</p>
        </div>

      </div>
    </main>
  );
}