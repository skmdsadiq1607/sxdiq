import React, { useState, useRef } from "react";
import { motion, useInView } from "framer-motion";
import { Mail, Phone, Linkedin, MapPin, ArrowRight, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import MagneticButton from "@/components/framer/MagneticButton";

const contactInfo = [
  { icon: Mail, label: "Direct Email", value: "skmdsadiq1607@gmail.com", href: "mailto:skmdsadiq1607@gmail.com" },
  { icon: Phone, label: "Phone & WhatsApp", value: "+91 9441921812", href: "tel:+919441921812" },
  { icon: Linkedin, label: "LinkedIn Network", value: "shaik-sadiq-b1650a377", href: "https://www.linkedin.com/in/shaik-sadiq-b1650a377" },
  { icon: MapPin, label: "Location Base", value: "Hyderabad, India", href: "" },
];

const Contact = () => {
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const containerRef = useRef(null);
  const isInView = useInView(containerRef, { once: true, margin: "-10%" });

  const [formData, setFormData] = useState({
    name: "",
    email: "",
    message: ""
  });

  const handleChange = (e) => {
    setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    // Simulate API call delay
    await new Promise(resolve => setTimeout(resolve, 1500));
    setIsSubmitting(false);
    toast({
      title: "Message Sent",
      description: "Thank you for reaching out! I will get back to you soon.",
    });
    setFormData({ name: "", email: "", message: "" });
  };

  return (
    <section ref={containerRef} id="contact" className="relative min-h-screen flex flex-col md:flex-row w-full font-times overflow-hidden bg-[#FFFFFF] text-[#000000] border-b border-black/10">
      
      {/* Center Divider - visible on md+ screens */}
      <div className="hidden md:block absolute left-1/2 top-0 bottom-0 w-[1px] bg-[#000000]/10 z-10"></div>

      {/* Left Half: White BG, Black Text */}
      <motion.div 
        className="w-full md:w-1/2 bg-[#FFFFFF] text-[#000000] p-8 md:p-16 lg:p-24 flex flex-col justify-center relative overflow-hidden"
        initial={{ x: "-100%" }}
        animate={isInView ? { x: 0 } : { x: "-100%" }}
        transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
      >
        {/* Giant Parallax Watermark Number */}
        <div className="absolute top-2 right-6 pointer-events-none select-none z-0">
          <h1 className="text-[30vw] md:text-[20vw] leading-none text-black/5 font-times tracking-tighter">
            07
          </h1>
        </div>

        <div className="max-w-xl mx-auto md:ml-auto md:mr-12 w-full relative z-10">
          <div className="flex items-center gap-2.5 mb-4">
            <span className="w-1.5 h-1.5 rounded-full bg-[#0052FF] shadow-[0_0_8px_rgba(0,82,255,0.85)]" />
            <span className="font-mono text-xs tracking-[0.25em] uppercase block text-black/60">
              07 / Contact
            </span>
          </div>
          <motion.h2 
            className="text-5xl md:text-7xl lg:text-8xl font-normal not-italic tracking-tight leading-none mb-6"
            initial={{ opacity: 0, y: 50 }}
            animate={isInView ? { opacity: 1, y: 0 } : { opacity: 0, y: 50 }}
            transition={{ duration: 1, delay: 0.3, ease: [0.16, 1, 0.3, 1] }}
          >
            Let's build<br />together.
          </motion.h2>

          {/* Clean Editorial Rule */}
          <div className="w-full h-[1px] bg-black/15 mb-12" />

          <div className="space-y-8 flex flex-col">
            {contactInfo.map((info, index) => (
              <motion.a
                key={index}
                href={info.href || "#"}
                className={`group flex items-center justify-between border-b border-[#000000]/20 pb-4 relative overflow-hidden ${!info.href ? 'cursor-default' : 'cursor-pointer'}`}
                initial={{ opacity: 0, x: -50 }}
                animate={isInView ? { opacity: 1, x: 0 } : { opacity: 0, x: -50 }}
                transition={{ duration: 0.8, delay: 0.5 + index * 0.1, ease: [0.16, 1, 0.3, 1] }}
              >
                <div className="flex flex-col">
                  <span className="text-sm uppercase tracking-widest text-[#000000]/50 mb-1">{info.label}</span>
                  <span className="text-xl md:text-2xl font-medium">{info.value}</span>
                </div>
                <div className="w-12 h-12 rounded-full border border-[#000000]/20 flex items-center justify-center group-hover:bg-[#0052FF] group-hover:text-[#FFFFFF] group-hover:border-[#0052FF] group-hover:shadow-[0_0_15px_rgba(0,82,255,0.4)] transition-all duration-300">
                  <info.icon size={20} />
                </div>
                {/* Hover underline slide */}
                <div className="absolute bottom-0 left-0 h-[1.5px] w-full bg-[#0052FF] origin-left scale-x-0 group-hover:scale-x-100 transition-transform duration-500 ease-out"></div>
              </motion.a>
            ))}
          </div>
        </div>
      </motion.div>

      {/* Right Half: White BG, Black Text */}
      <motion.div 
        className="w-full md:w-1/2 bg-[#FFFFFF] text-[#000000] p-8 md:p-16 lg:p-24 flex flex-col justify-center relative"
        initial={{ x: "100%" }}
        animate={isInView ? { x: 0 } : { x: "100%" }}
        transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
      >
        <div className="max-w-xl mx-auto md:mr-auto md:ml-12 w-full">
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={isInView ? { opacity: 1, y: 0 } : { opacity: 0, y: 30 }}
            transition={{ duration: 0.8, delay: 0.4 }}
            className="mb-16"
          >
            <p className="text-[#000000]/60 uppercase tracking-widest text-sm mb-4">Send a message</p>
          </motion.div>

          <form onSubmit={handleSubmit} className="space-y-12">
            {[
              { id: "name", label: "Full Name", type: "text", placeholder: "Your Name" },
              { id: "email", label: "Email Address", type: "email", placeholder: "your.email@example.com" }
            ].map((field, index) => (
              <motion.div 
                key={field.id}
                className="relative"
                initial={{ opacity: 0, y: 30 }}
                animate={isInView ? { opacity: 1, y: 0 } : { opacity: 0, y: 30 }}
                transition={{ duration: 0.8, delay: 0.6 + index * 0.1 }}
              >
                <label htmlFor={field.id} className="block text-sm uppercase tracking-widest text-[#000000]/50 mb-2">{field.label}</label>
                <input
                  type={field.type}
                  id={field.id}
                  name={field.id}
                  value={formData[field.id]}
                  onChange={handleChange}
                  required
                  placeholder={field.placeholder}
                  className="w-full bg-transparent border-b border-[#000000]/20 py-4 text-xl md:text-2xl text-[#000000] placeholder:text-[#000000]/30 focus:outline-none focus:border-[#0052FF] focus:shadow-[0_2px_15px_rgba(0,82,255,0.25)] transition-all duration-300"
                />
              </motion.div>
            ))}

            <motion.div 
              className="relative"
              initial={{ opacity: 0, y: 30 }}
              animate={isInView ? { opacity: 1, y: 0 } : { opacity: 0, y: 30 }}
              transition={{ duration: 0.8, delay: 0.8 }}
            >
              <label htmlFor="message" className="block text-sm uppercase tracking-widest text-[#000000]/50 mb-2">Message</label>
              <textarea
                id="message"
                name="message"
                value={formData.message}
                onChange={handleChange}
                required
                rows={4}
                placeholder="Tell me about your project or inquiry..."
                className="w-full bg-transparent border-b border-[#000000]/20 py-4 text-xl md:text-2xl text-[#000000] placeholder:text-[#000000]/30 focus:outline-none focus:border-[#0052FF] focus:shadow-[0_2px_15px_rgba(0,82,255,0.25)] transition-all duration-300 resize-none"
              ></textarea>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 30 }}
              animate={isInView ? { opacity: 1, y: 0 } : { opacity: 0, y: 30 }}
              transition={{ duration: 0.8, delay: 0.9 }}
              className="pt-8"
            >
              <MagneticButton className="w-full" strength={0.14} maxOffset={6} shimmerTone="light">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="group relative flex items-center justify-center gap-4 bg-[#000000] text-[#FFFFFF] px-8 py-5 rounded-full w-full overflow-hidden disabled:opacity-70 transition-all hover:bg-neutral-800 hover:shadow-[0_0_35px_rgba(0,82,255,0.35)] active:scale-95 shadow-lg"
                >
                  <span className="relative z-10 text-lg uppercase tracking-widest font-medium">
                    {isSubmitting ? "Sending..." : "Send Message"}
                  </span>
                  {isSubmitting ? (
                    <Loader2 className="relative z-10 animate-spin" size={20} />
                  ) : (
                    <ArrowRight className="relative z-10 group-hover:translate-x-2 transition-transform text-[#0052FF]" size={20} />
                  )}
                  <div className="absolute inset-0 bg-[#0047AB]/20 scale-x-0 group-hover:scale-x-100 origin-left transition-transform duration-500 ease-out rounded-full"></div>
                </button>
              </MagneticButton>
            </motion.div>
          </form>
        </div>
      </motion.div>

    </section>
  );
};

export default Contact;
